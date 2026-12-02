"""Servidor del coliseo: entrega el juego y es el único que habla con Claude.

La clave de la API vive solo aquí (variable de entorno), nunca en el navegador.
Cada petición a /api/decidir es independiente: recibe la observación de UN gallo
y devuelve su decisión. El servidor no guarda estado ni ve la simulación.
"""
import json
import os
from pathlib import Path

import time

import anthropic
from aiohttp import web

MODELO = "claude-haiku-5-5"  # decisiones rápidas: la latencia manda
WEB = Path(__file__).resolve().parent.parent / "web"
PUERTO = int(os.environ.get("PORT", "8787"))

# Sin clave, el servidor arranca igual y los gallos pelean con su instinto.
cliente = anthropic.AsyncAnthropic() if os.environ.get("ANTHROPIC_API_KEY") else None


def _tope(nombre: str, defecto: int) -> int:
    try:
        return max(1, int(os.environ.get(nombre) or defecto))
    except ValueError:
        return defecto


# Tope de gasto: llamadas a la API por minuto y por día, entre todas las salas y todos los jugadores.
# Al llegar al tope los gallos siguen peleando con instinto. El contador vive en memoria: se reinicia con el servicio.
MAX_MINUTO = _tope("IA_MAX_MINUTO", 180)
MAX_DIA = _tope("IA_MAX_DIA", 15000)
uso = {"minuto": 0, "n_minuto": 0, "dia": "", "n_dia": 0}


def hay_cupo() -> str | None:
    """Cuenta una llamada. Devuelve None si cabe, o cuál tope se alcanzó."""
    ahora = time.time()
    minuto, dia = int(ahora // 60), time.strftime("%Y-%m-%d", time.gmtime(ahora))
    if uso["minuto"] != minuto:
        uso["minuto"], uso["n_minuto"] = minuto, 0
    if uso["dia"] != dia:
        uso["dia"], uso["n_dia"] = dia, 0
    if uso["n_dia"] >= MAX_DIA:
        return "dia"
    if uso["n_minuto"] >= MAX_MINUTO:
        return "minuto"
    uso["n_minuto"] += 1
    uso["n_dia"] += 1
    return None

ESQUEMA = {
    "type": "object",
    "properties": {
        "pensamiento": {"type": "string", "description": "Una frase corta: qué ves y por qué eliges esto."},
        "movimiento": {"type": "string", "enum": ["presionar", "retroceder", "rodear_izquierda", "rodear_derecha", "mantener_distancia", "al_centro"]},
        "ataque": {"type": "string", "enum": ["pico", "garras", "salto_garras", "ninguno"]},
        "defensa": {"type": "string", "enum": ["bloquear", "esquivar", "saltar", "contraatacar", "ninguna"]},
        "dash": {"type": "string", "enum": ["para_atacar", "para_escapar", "no"]},
        "habilidad": {"type": "string", "enum": ["ninguna", "basica", "definitiva", "trance", "carga"]},
        "nota": {"type": "string", "description": "Memoria privada para tu próxima decisión (patrones del rival, plan)."},
    },
    "required": ["pensamiento", "movimiento", "ataque", "defensa", "dash", "habilidad", "nota"],
    "additionalProperties": False,
}

HABILIDADES = {
    "espuelas_fuego": "Espuelas de Fuego: embestida en llamas en línea recta, de lejos. Golpea fuerte y deja al rival ardiendo unos segundos. Se evita con un dash lateral; bloquearla reduce el daño pero cuesta muchísima estamina.",
    "meteoro": "Meteoro: salta altísimo y cae sobre la posición del rival con una onda expansiva. Es su golpe más fuerte. Se evita saliendo del área con un dash o estando en el aire al momento del impacto. Es imbloqueable: atraviesa el escudo.",
    "paso_relampago": "Paso Relámpago: se teletransporta a la espalda del rival y suelta una ráfaga de picotazos. Como llega por detrás, el bloqueo no sirve al principio; se evita con un dash en cuanto aparece.",
    "tormenta_plumas": "Tormenta de Plumas: gira y lanza un anillo de plumas cortantes que se expande a ras de suelo a su alrededor. Hay que estar cerca para lanzarla. Se evita saltando por encima. Es imbloqueable: atraviesa el escudo.",
    "mirada_carmesi": "Mirada Carmesí: entra en trance unos segundos; mientras dura, el rival se mueve y ataca en cámara lenta. No golpea por sí sola: sirve para abrir combos o escapar.",
    "mirada_zafiro": "Mirada Zafiro: entra en trance unos segundos; mientras dura, el rival se mueve y ataca en cámara lenta. No golpea por sí sola: sirve para abrir combos o escapar.",
}

PERFILES = [
    {
        "nombre": "Brasa",
        "personalidad": "Eres agresivo y orgulloso: te gusta presionar y buscar el intercambio, pero no regalas la estamina.",
        "basica": "espuelas_fuego", "definitiva": "meteoro", "trance": "mirada_carmesi",
    },
    {
        "nombre": "Zafiro",
        "personalidad": "Eres paciente y calculador: controlas la distancia, castigas los errores con contraataques y no te precipitas.",
        "basica": "paso_relampago", "definitiva": "tormenta_plumas", "trance": "mirada_zafiro",
    },
]


def sistema(i: int) -> str:
    yo, rival = PERFILES[i], PERFILES[1 - i]
    return f"""Eres {yo["nombre"]}, un gallo de pelea low poly en un coliseo. {yo["personalidad"]}

Controlas tu cuerpo eligiendo una táctica. Un controlador la ejecuta cuadro a cuadro hasta tu siguiente decisión, que llega más o menos un segundo después, así que elige algo que siga siendo bueno durante ese segundo. Ganas la ronda dejando al rival sin vida, o teniendo más vida que él cuando se acaba el tiempo. La pelea es al mejor de tres rondas.

El espacio: la arena es un círculo de 11 m de radio centrado en (0,0) y rodeado por una pared. Las posiciones vienen como [x, altura, z]. Si te golpean y sales volando contra la pared, recibes daño extra y quedas aturdido más tiempo, así que estar acorralado es peligroso, para ti y para él.

Qué puedes hacer:
- movimiento: "presionar" (ir hacia él), "retroceder", "rodear_izquierda" / "rodear_derecha" (girar a su alrededor a unos 2 m, a tiro de pico), "mantener_distancia" (quedarte a 3-4 m), "al_centro".
- ataque (se lanza solo cuando el rival queda a tiro):
  - "pico": rápido, poco daño, barato. Difícil de reaccionar.
  - "garras": lento, bastante daño, caro, empuja mucho. Fácil de ver venir, pero gasta mucha estamina al que lo bloquea.
  - "salto_garras": saltas hacia él, usas el doble salto si aún está lejos y caes con las garras: el ataque normal más fuerte. Sirve desde lejos y un bloqueo solo le quita parte del daño, pero si falla quedas expuesto al aterrizar.
  - "ninguno".
  Combos: cuando un pico o unas garras conectan, el controlador encadena solo los siguientes golpes hasta un remate (ráfaga, espolón que lanza al rival por el aire, tornado de garras o una finta que rompe la guardia). Después de un remate hay un breve descanso sin poder atacar. Abrir con "pico" es más seguro; abrir con "garras" busca el remate más fuerte.
- defensa: el reflejo que se dispara solo cuando el rival empieza un ataque o una habilidad cerca de ti.
  - "bloquear": te cubres con las alas tras un escudo. Reduce casi todo el daño de golpes normales y habilidades básicas, pero no para las definitivas (son imbloqueables), pero cada bloqueo te cuesta estamina; si llegas a 0 te rompen la guardia y quedas aturdido.
  - "contraatacar": bloqueas y respondes con un picotazo mientras él se recupera.
  - "esquivar": dash lateral con un instante de invulnerabilidad (cuesta estamina y el dash tiene recarga).
  - "saltar": te quitas del golpe saltando; contra una habilidad encadena el doble salto para seguir en el aire.
  - "ninguna": te la juegas.
- dash: "para_atacar" (cerrar distancia de golpe cuando presionas), "para_escapar" (salir cuando te tienen encima) o "no".
- habilidad: gastas furia para un movimiento especial. La furia sube al dar y al recibir golpes y vuelve a cero en cada ronda. Después de usar una habilidad, esa habilidad entra en recarga y no puedes repetirla hasta que termine. Elige "basica", "definitiva" o "trance" para lanzarla en cuanto esté lista (furia suficiente y sin recarga) y el rival esté a tiro; "ninguna" para guardarla.
  - Tu básica: {HABILIDADES[yo["basica"]]}
  - Tu definitiva: {HABILIDADES[yo["definitiva"]]}
  - Tu trance: {HABILIDADES[yo["trance"]]}
  - "carga" (los dos gallos la tienen): Rayo Cargado. Te quedas quieto cargando mientras se gasta tu furia y, cuando el rival se acerca o la carga se llena, sueltas un rayo en línea recta; cuanto más cargado, más daño. Mientras cargas no puedes defenderte, así que úsalo de lejos. Se esquiva con un dash lateral y se puede bloquear.

Las habilidades de tu rival, para que prepares la defensa adecuada cuando tenga furia:
  - {HABILIDADES[rival["basica"]]}
  - {HABILIDADES[rival["definitiva"]]}
  - {HABILIDADES[rival["trance"]]} Si en tu observación aparece "ralentizado": true, estás bajo su trance: no intercambies golpes, aléjate o cúbrete hasta que pase.

La estamina se recupera sola cuando no atacas ni bloqueas. Sin estamina no puedes atacar ni hacer dash.

Los números exactos (daño, costos de estamina y furia, tiempos de preparación y de recarga, y los atributos de cada gallo: vida, velocidad, fuerza y aguante) vienen en el campo "reglas" de cada observación. El balance del juego se ajusta entre peleas, así que decide con esos números y no con suposiciones: si tu rival pega más fuerte o es más rápido que tú, adapta el plan.

En cada turno recibes un JSON con tu estado, lo que percibes del rival, los eventos recientes, tu nota anterior y tus últimas decisiones. Lee lo que está pasando y adapta la táctica: si algo no funcionó, cambia. Usa "nota" para recordar los patrones del rival y tu plan; es tu única memoria entre decisiones. "pensamiento" es una frase corta que verá el público."""


SISTEMAS = [sistema(0), sistema(1)]


def fallo(mensaje: str, estado: int, definitivo: bool = False) -> web.Response:
    return web.json_response({"error": mensaje, "definitivo": definitivo}, status=estado)


async def estado(_: web.Request) -> web.Response:
    return web.json_response({"llm": cliente is not None, "modelo": MODELO, "hoy": uso["n_dia"], "tope_dia": MAX_DIA, "tope_minuto": MAX_MINUTO})


async def reglas(_: web.Request) -> web.Response:
    """Las instrucciones de cada gallo y el formato de la decisión, para quien juega con su propia clave."""
    return web.json_response({"sistemas": SISTEMAS, "esquema": ESQUEMA})


async def decidir(request: web.Request) -> web.Response:
    if cliente is None:
        return fallo("El servidor no tiene ANTHROPIC_API_KEY.", 503, definitivo=True)
    try:
        cuerpo = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError):
        return fallo("JSON inválido.", 400)
    gallo, entrada = cuerpo.get("gallo"), cuerpo.get("entrada")
    if gallo not in (0, 1) or not isinstance(entrada, dict):
        return fallo("Petición mal formada.", 400)
    tope = hay_cupo()
    if tope == "dia":
        return fallo("Se alcanzó el tope diario de llamadas a la IA.", 429, definitivo=True)
    if tope == "minuto":
        return fallo("Se alcanzó el tope de llamadas a la IA por minuto.", 429)

    try:
        # Una decisión vieja no sirve: sin reintentos y con un tope de 6 s.
        resp = await cliente.with_options(timeout=6.0, max_retries=0).messages.create(
            model=MODELO,
            max_tokens=700,  # la salida es un JSON diminuto
            system=SISTEMAS[gallo],
            thinking={"type": "disabled"},  # Haiku 5.5 lo admite con esfuerzo bajo
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": ESQUEMA}},
            messages=[{"role": "user", "content": json.dumps(entrada, ensure_ascii=False)}],
        )
    except (anthropic.AuthenticationError, anthropic.PermissionDeniedError):
        return fallo("La API rechazó la clave.", 401, definitivo=True)
    except anthropic.RateLimitError:
        return fallo("Límite de peticiones de la API.", 429)
    except anthropic.APIConnectionError:
        return fallo("Sin respuesta a tiempo de la API.", 504)
    except anthropic.APIStatusError as e:
        return fallo(f"Error {e.status_code} de la API.", 502)

    if resp.stop_reason != "end_turn":
        return fallo(f"Respuesta incompleta ({resp.stop_reason}).", 502)
    texto = next((b.text for b in resp.content if b.type == "text"), None)
    try:
        decision = json.loads(texto or "")
    except json.JSONDecodeError:
        return fallo("El modelo no devolvió JSON.", 502)
    return web.json_response({"decision": decision, "modelo": MODELO})


async def inicio(_: web.Request) -> web.FileResponse:
    return web.FileResponse(WEB / "index.html")


@web.middleware
async def sin_cache(request: web.Request, handler):
    resp = await handler(request)
    resp.headers["Cache-Control"] = "no-store"
    return resp


app = web.Application(middlewares=[sin_cache], client_max_size=32 * 1024)
app.add_routes([
    web.get("/api/estado", estado),
    web.get("/api/sistema", reglas),
    web.post("/api/decidir", decidir),
    web.get("/", inicio),
    web.static("/", WEB),
])

if __name__ == "__main__":
    print(f"Coliseo en el puerto {PUERTO} · IA {'activa' if cliente else 'sin clave (instinto)'}", flush=True)
    web.run_app(app, host="0.0.0.0", port=PUERTO, print=None)
