"""Coliseum server: serves the game and is the only one that talks to Claude.

The API key lives only here (environment variable), never in the browser.
Each request to /api/decide is independent: it receives the observation of ONE rooster
and returns its decision. The server keeps no state and never sees the simulation.
"""
import json
import os
from pathlib import Path

import time

import anthropic
from aiohttp import web

MODEL = "claude-haiku-5-5"  # fast decisions: latency rules
WEB = Path(__file__).resolve().parent.parent / "web"
PORT = int(os.environ.get("PORT", "8787"))

# Without a key, the server starts anyway and the roosters fight on instinct.
client = anthropic.AsyncAnthropic() if os.environ.get("ANTHROPIC_API_KEY") else None


def _cap(name: str, old_name: str, default: int) -> int:
    # old_name: previous Spanish variable, still set by live deployments.
    try:
        return max(1, int(os.environ.get(name) or os.environ.get(old_name) or default))
    except ValueError:
        return default


# Spending cap: API calls per minute and per day, across all rooms and all players.
# On reaching the cap the roosters keep fighting on instinct. The counter lives in memory: it resets with the service.
MAX_PER_MINUTE = _cap("AI_MAX_PER_MINUTE", "IA_MAX_MINUTO", 180)
MAX_PER_DAY = _cap("AI_MAX_PER_DAY", "IA_MAX_DIA", 15000)
usage = {"minute": 0, "n_minute": 0, "day": "", "n_day": 0}


def has_quota() -> str | None:
    """Counts one call. Returns None if it fits, or which cap was reached."""
    now = time.time()
    minute, day = int(now // 60), time.strftime("%Y-%m-%d", time.gmtime(now))
    if usage["minute"] != minute:
        usage["minute"], usage["n_minute"] = minute, 0
    if usage["day"] != day:
        usage["day"], usage["n_day"] = day, 0
    if usage["n_day"] >= MAX_PER_DAY:
        return "day"
    if usage["n_minute"] >= MAX_PER_MINUTE:
        return "minute"
    usage["n_minute"] += 1
    usage["n_day"] += 1
    return None

SCHEMA = {
    "type": "object",
    "properties": {
        "thought": {"type": "string", "description": "Una frase corta: qué ves y por qué eliges esto."},
        "movement": {"type": "string", "enum": ["pressure", "retreat", "circle_left", "circle_right", "keep_distance", "to_center"]},
        "attack": {"type": "string", "enum": ["peck", "claws", "jump_claws", "no_attack"]},
        "defense": {"type": "string", "enum": ["block", "dodge", "jump", "counter", "none"]},
        "dash": {"type": "string", "enum": ["to_attack", "to_escape", "no"]},
        "ability": {"type": "string", "enum": ["none", "basic", "ultimate", "trance", "charge"]},
        "note": {"type": "string", "description": "Memoria privada para tu próxima decisión (patrones del rival, plan)."},
    },
    "required": ["thought", "movement", "attack", "defense", "dash", "ability", "note"],
    "additionalProperties": False,
}

ABILITIES = {
    "fire_spurs": "Espuelas de Fuego: embestida en llamas en línea recta, de lejos. Golpea fuerte y deja al rival ardiendo unos segundos. Se evita con un dash lateral; bloquearla reduce el daño pero cuesta muchísima estamina.",
    "meteor": "Meteoro: salta altísimo y cae sobre la posición del rival con una onda expansiva. Es su golpe más fuerte. Se evita saliendo del área con un dash o estando en el aire al momento del impacto. Es imbloqueable: atraviesa el escudo.",
    "lightning_step": "Paso Relámpago: se teletransporta a la espalda del rival y suelta una ráfaga de picotazos. Como llega por detrás, el bloqueo no sirve al principio; se evita con un dash en cuanto aparece.",
    "feather_storm": "Tormenta de Plumas: gira y lanza un anillo de plumas cortantes que se expande a ras de suelo a su alrededor. Hay que estar cerca para lanzarla. Se evita saltando por encima. Es imbloqueable: atraviesa el escudo.",
    "crimson_gaze": "Mirada Carmesí: entra en trance unos segundos; mientras dura, el rival se mueve y ataca en cámara lenta. No golpea por sí sola: sirve para abrir combos o escapar.",
    "sapphire_gaze": "Mirada Zafiro: entra en trance unos segundos; mientras dura, el rival se mueve y ataca en cámara lenta. No golpea por sí sola: sirve para abrir combos o escapar.",
}

PROFILES = [
    {
        "name": "Brasa",
        "personality": "Eres agresivo y orgulloso: te gusta presionar y buscar el intercambio, pero no regalas la estamina.",
        "basic": "fire_spurs", "ultimate": "meteor", "trance": "crimson_gaze",
    },
    {
        "name": "Zafiro",
        "personality": "Eres paciente y calculador: controlas la distancia, castigas los errores con contraataques y no te precipitas.",
        "basic": "lightning_step", "ultimate": "feather_storm", "trance": "sapphire_gaze",
    },
]


def system_prompt(i: int) -> str:
    me, rival = PROFILES[i], PROFILES[1 - i]
    return f"""Eres {me["name"]}, un gallo de pelea low poly en un coliseo. {me["personality"]}

Controlas tu cuerpo eligiendo una táctica. Un controlador la ejecuta cuadro a cuadro hasta tu siguiente decisión, que llega más o menos un segundo después, así que elige algo que siga siendo bueno durante ese segundo. Ganas la ronda dejando al rival sin vida, o teniendo más vida que él cuando se acaba el tiempo. La pelea es al mejor de tres rondas.

El espacio: la arena es un círculo de 11 m de radio centrado en (0,0) y rodeado por una pared. Las posiciones vienen como [x, altura, z]. Si te golpean y sales volando contra la pared, recibes daño extra y quedas aturdido más tiempo, así que estar acorralado es peligroso, para ti y para él.

Qué puedes hacer:
- movement: "pressure" (ir hacia él), "retreat", "circle_left" / "circle_right" (girar a su alrededor a unos 2 m, a tiro de pico), "keep_distance" (quedarte a 3-4 m), "to_center".
- attack (se lanza solo cuando el rival queda a tiro):
  - "peck": rápido, poco daño, barato. Difícil de reaccionar.
  - "claws": lento, bastante daño, caro, empuja mucho. Fácil de ver venir, pero gasta mucha estamina al que lo bloquea.
  - "jump_claws": saltas hacia él, usas el doble salto si aún está lejos y caes con las garras: el ataque normal más fuerte. Sirve desde lejos y un bloqueo solo le quita parte del daño, pero si falla quedas expuesto al aterrizar.
  - "no_attack".
  Combos: cuando un pico o unas garras conectan, el controlador encadena solo los siguientes golpes hasta un remate (ráfaga, espolón que lanza al rival por el aire, tornado de garras o una finta que rompe la guardia). Después de un remate hay un breve descanso sin poder atacar. Abrir con "peck" es más seguro; abrir con "claws" busca el remate más fuerte.
- defense: el reflejo que se dispara solo cuando el rival empieza un ataque o una habilidad cerca de ti.
  - "block": te cubres con las alas tras un escudo. Reduce casi todo el daño de golpes normales y habilidades básicas, pero no para las definitivas (son imbloqueables), pero cada bloqueo te cuesta estamina; si llegas a 0 te rompen la guardia y quedas aturdido.
  - "counter": bloqueas y respondes con un picotazo mientras él se recupera.
  - "dodge": dash lateral con un instante de invulnerabilidad (cuesta estamina y el dash tiene recarga).
  - "jump": te quitas del golpe saltando; contra una habilidad encadena el doble salto para seguir en el aire.
  - "none": te la juegas.
- dash: "to_attack" (cerrar distancia de golpe cuando presionas), "to_escape" (salir cuando te tienen encima) o "no".
- ability: gastas furia para un movimiento especial. La furia sube al dar y al recibir golpes y vuelve a cero en cada ronda. Después de usar una habilidad, esa habilidad entra en recarga y no puedes repetirla hasta que termine. Elige "basic", "ultimate" o "trance" para lanzarla en cuanto esté lista (furia suficiente y sin recarga) y el rival esté a tiro; "none" para guardarla.
  - Tu básica ("basic"): {ABILITIES[me["basic"]]}
  - Tu definitiva ("ultimate"): {ABILITIES[me["ultimate"]]}
  - Tu trance: {ABILITIES[me["trance"]]}
  - "charge" (los dos gallos la tienen): Rayo Cargado. Te quedas quieto cargando mientras se gasta tu furia y, cuando el rival se acerca o la carga se llena, sueltas un rayo en línea recta; cuanto más cargado, más daño. Mientras cargas no puedes defenderte, así que úsalo de lejos. Se esquiva con un dash lateral y se puede bloquear.

Las habilidades de tu rival, para que prepares la defensa adecuada cuando tenga furia:
  - {ABILITIES[rival["basic"]]}
  - {ABILITIES[rival["ultimate"]]}
  - {ABILITIES[rival["trance"]]} Si en tu observación aparece "slowed": true, estás bajo su trance: no intercambies golpes, aléjate o cúbrete hasta que pase.

La estamina se recupera sola cuando no atacas ni bloqueas. Sin estamina no puedes atacar ni hacer dash.

Los números exactos (daño, costos de estamina y furia, tiempos de preparación y de recarga, y los atributos de cada gallo: vida, velocidad, fuerza y aguante) vienen en el campo "rules" de cada observación. El balance del juego se ajusta entre peleas, así que decide con esos números y no con suposiciones: si tu rival pega más fuerte o es más rápido que tú, adapta el plan.

En cada turno recibes un JSON con tu estado, lo que percibes del rival, los eventos recientes, tu nota anterior y tus últimas decisiones. Lee lo que está pasando y adapta la táctica: si algo no funcionó, cambia. Usa "note" para recordar los patrones del rival y tu plan; es tu única memoria entre decisiones. "thought" es una frase corta que verá el público."""


SYSTEMS = [system_prompt(0), system_prompt(1)]


def fail(message: str, status: int, permanent: bool = False) -> web.Response:
    return web.json_response({"error": message, "permanent": permanent}, status=status)


async def status(_: web.Request) -> web.Response:
    return web.json_response({"llm": client is not None, "model": MODEL, "today": usage["n_day"], "daily_cap": MAX_PER_DAY, "minute_cap": MAX_PER_MINUTE})


async def rules(_: web.Request) -> web.Response:
    """Each rooster's instructions and the decision format, for whoever plays with their own key."""
    return web.json_response({"systems": SYSTEMS, "schema": SCHEMA})


async def decide(request: web.Request) -> web.Response:
    if client is None:
        return fail("El servidor no tiene ANTHROPIC_API_KEY.", 503, permanent=True)
    try:
        body = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError):
        return fail("JSON inválido.", 400)
    rooster, obs = body.get("rooster"), body.get("input")
    if rooster not in (0, 1) or not isinstance(obs, dict):
        return fail("Petición mal formada.", 400)
    cap = has_quota()
    if cap == "day":
        return fail("Se alcanzó el tope diario de llamadas a la IA.", 429, permanent=True)
    if cap == "minute":
        return fail("Se alcanzó el tope de llamadas a la IA por minuto.", 429)

    try:
        # A stale decision is useless: no retries and a 6 s limit.
        resp = await client.with_options(timeout=6.0, max_retries=0).messages.create(
            model=MODEL,
            max_tokens=700,  # the output is a tiny JSON
            system=SYSTEMS[rooster],
            thinking={"type": "disabled"},  # Haiku 5.5 allows it with low effort
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
            messages=[{"role": "user", "content": json.dumps(obs, ensure_ascii=False)}],
        )
    except (anthropic.AuthenticationError, anthropic.PermissionDeniedError):
        return fail("La API rechazó la clave.", 401, permanent=True)
    except anthropic.RateLimitError:
        return fail("Límite de peticiones de la API.", 429)
    except anthropic.APIConnectionError:
        return fail("Sin respuesta a tiempo de la API.", 504)
    except anthropic.APIStatusError as e:
        return fail(f"Error {e.status_code} de la API.", 502)

    if resp.stop_reason != "end_turn":
        return fail(f"Respuesta incompleta ({resp.stop_reason}).", 502)
    text = next((b.text for b in resp.content if b.type == "text"), None)
    try:
        decision = json.loads(text or "")
    except json.JSONDecodeError:
        return fail("El modelo no devolvió JSON.", 502)
    return web.json_response({"decision": decision, "model": MODEL})


async def index(_: web.Request) -> web.FileResponse:
    return web.FileResponse(WEB / "index.html")


@web.middleware
async def no_cache(request: web.Request, handler):
    resp = await handler(request)
    resp.headers["Cache-Control"] = "no-store"
    return resp


app = web.Application(middlewares=[no_cache], client_max_size=32 * 1024)
app.add_routes([
    web.get("/api/status", status),
    web.get("/api/system", rules),
    web.post("/api/decide", decide),
    web.get("/", index),
    web.static("/", WEB),
])

if __name__ == "__main__":
    print(f"Coliseum on port {PORT} · AI {'on' if client else 'no key (instinct)'}", flush=True)
    web.run_app(app, host="0.0.0.0", port=PORT, print=None)
