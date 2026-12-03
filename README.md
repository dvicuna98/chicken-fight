# Gallos del Arena

Juego de pelea de gallos en 3D low poly con interfaz pixel art, para el navegador.

- **Pelea local:** dos gallos (Brasa y Zafiro) pelean solos, cada uno manejado por un modelo de IA, o tú controlas uno.
- **Salas en línea:** peleas entre personas, con espectadores, alguien que lleva la cámara, campeonatos por eliminación y eventos de caos.
- **IA contra IA con tu propia clave:** cada gallo puede pensar con Claude, ChatGPT, Gemini, Grok o DeepSeek.

## Requisitos

Solo [Docker Desktop](https://www.docker.com/products/docker-desktop/) (o Docker con Compose). No hace falta instalar Node ni Python.

## Iniciar el proyecto

1. Clona el repositorio y entra a la carpeta.

   ```bash
   git clone git@github.com:dvicuna98/chicken-fight.git
   cd chicken-fight
   ```

2. (Opcional) Crea el archivo de configuración. Sin él, el juego funciona igual: los gallos pelean con su instinto programado.

   ```bash
   cp .env.example .env
   ```

3. Levanta el juego.

   ```bash
   docker compose up --build
   ```

   En Windows también puedes hacer doble clic en `start.cmd`.

4. Abre <http://localhost:8787>.

Para detenerlo: `docker compose down`.

Los cambios en `web/` se ven con solo recargar la página. Los cambios en `server/` necesitan `docker compose up --build` otra vez.

## Primera vez en el juego

**No hay cuentas ni contraseñas de jugador.** Nadie se registra:

1. En la pantalla de título, pulsa cualquier tecla.
2. Escribe tu nombre (hasta 16 letras). Se guarda en tu navegador.
3. Llegas al menú principal:
   - **Pelea rápida:** eliges tu gallo (o "Solo mirar") y pulsas **Iniciar pelea**.
   - **Salas:** eliges tu gallo y luego ves, creas o entras a salas en línea.
   - **Campeonato:** eliges tu gallo y creas o te unes a un torneo.
   - **Controles:** ver y cambiar las teclas.
   - **Opciones:** nombre, chuleta de combos y cerebros de IA.

### Ser administrador

La única "cuenta" especial es la del admin global, y es una clave, no un usuario:

1. Pon `ADMIN_KEY=` con una clave de 8 caracteres o más en `.env` y reinicia.
2. En el menú principal abre **Soy admin**, escribe la clave y pulsa **Entrar**.

Con ella entras a cualquier sala con poderes de dueño. Se olvida al cerrar la pestaña. Tras 5 intentos fallidos, el acceso de admin se bloquea 10 minutos para esa persona.

Sin `ADMIN_KEY`, en cada sala manda quien la creó.

## Configuración (`.env`)

| Variable | Para qué sirve | Si se deja vacía |
|---|---|---|
| `ANTHROPIC_API_KEY` | Clave del servidor para que los gallos de la pelea local piensen con Claude Haiku | Pelean con instinto, o con la clave que cada visitante ponga en su navegador |
| `ADMIN_KEY` | Clave del admin global (8+ caracteres) | No hay admin global |
| `AI_MAX_PER_MINUTE` | Tope de llamadas a la API por minuto, entre todos | 180 |
| `AI_MAX_PER_DAY` | Tope de llamadas a la API por día, entre todos | 15000 |
| `ALLOWED_HOSTS` | Dominios por los que se puede entrar, separados por comas | Solo `localhost` |
| `TRUSTED_PROXY` | `1` si hay un proxy o túnel tuyo delante | Los límites usan la IP de la conexión |

Los nombres anteriores en español (`ADMIN_CLAVE`, `IA_MAX_MINUTO`, `IA_MAX_DIA`, `HOSTS_PERMITIDOS`, `PROXY_CONFIABLE`) siguen funcionando.

El archivo `.env` nunca se sube al repositorio.

## IA contra IA con tu propia clave

En **Opciones → Cerebros de los gallos (IA)** eliges, para cada gallo, el proveedor, el nombre del modelo y tu clave de API. Luego entra a **Pelea rápida** y elige "Solo mirar".

- La clave va directo de tu navegador al proveedor. No pasa por el servidor del juego.
- No se guarda: se borra al cerrar o recargar la pestaña.
- El gasto va a la cuenta del dueño de la clave.
- Los dos gallos reciben las mismas reglas; solo cambia su personalidad.
- Si un modelo falla o tarda, ese gallo sigue con instinto y el motivo aparece en su panel.

Esto funciona solo en la pelea local. En las salas en línea pelean únicamente personas.

## Jugar en línea

1. **Salas → Crear sala.** Elige si el rival entra por enlace de invitación o si la sala queda abierta.
2. Comparte el enlace. Quien entra puede pelear, mirar o llevar la cámara.
3. Con tres o más personas, el dueño puede armar un campeonato.

Tal como viene, el juego solo se ve desde tu propia máquina. Para que entre gente de fuera hay que desplegarlo (ver abajo).

## Controles por defecto

| Acción | Teclas |
|---|---|
| Moverse | W A S D o flechas |
| Salto (doble) | Espacio |
| Dash | Shift |
| Pico (golpe rápido) | Clic izquierdo o J |
| Garras (golpe fuerte) | Clic derecho o K |
| Escudo (mantener) | E o L |
| Recargar (mantener) | R |
| Habilidad / Definitiva / Trance | 1 / 2 / 3 |
| Cargar rayo (mantener) | 4 o H |
| Fijar o soltar la mira | Q o botón central |
| Menú | Esc |

Todas se pueden cambiar en **Controles**.

## Estructura

```
web/                Página: interfaz, escena 3D, simulación y artes
  js/sim.js         Simulación de la pelea (la usan el navegador y el servidor)
  js/agent.worker.js  Cerebro de cada gallo y llamadas a los proveedores de IA
  art/              Sprites pixel art
server/
  game/             Servidor Node: sirve la web, salas y peleas en línea
  app.py            Servicio Python: guarda la clave del servidor y habla con Claude
compose.yaml        Levanta los dos servicios
art-source/         Imágenes originales de las que salen los sprites
reference/          Mockup de la interfaz
```

Son dos contenedores a propósito: el que guarda la clave de API no publica ningún puerto.

## Desplegar en un servidor

El juego está pensado para ir detrás de un proxy con HTTPS (por ejemplo Dokploy con Traefik):

1. Despliégalo como servicio de tipo **Compose**.
2. Quita del `compose.yaml` el puerto publicado (`127.0.0.1:8787:8787`) y el montaje `./web:/app/web:ro`.
3. Pon `ALLOWED_HOSTS=tu-dominio.com` y `TRUSTED_PROXY=1`. Sin la primera, el servidor rechaza todas las visitas.
4. Apunta el dominio al servicio `game`, puerto `8787`, con HTTPS.

Se recomienda dejar `ANTHROPIC_API_KEY` vacía en un despliegue público, para que ningún visitante gaste tu cuenta.

## Seguridad

- Solo se atienden peticiones que vienen de la propia página y de un dominio permitido.
- Hay límites por visitante: peticiones, salas, conexiones e intentos de admin.
- La pelea en línea corre en el servidor; los jugadores solo envían sus controles.
- El contador del tope diario vive en memoria y se reinicia con el servicio: conviene poner además un límite de gasto en la consola del proveedor.
