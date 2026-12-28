# Probador Virtual

Extensión de Chrome que te muestra usando un producto de cualquier tienda online. Cargás tus fotos una vez, tocás **Probármelo** sobre la foto de un producto y la preview aparece al costado, sin salir de la página.

Funciona con tu propia API key de Gemini. No hay backend: tus fotos y tu key van de tu navegador a Google, sin pasar por ningún servidor de este proyecto.

## Qué necesitás

- Chrome 116 o posterior, en una computadora.
- Una API key de Gemini con facturación activa. Generar imágenes no tiene capa gratuita: con el modelo recomendado, cada preview cuesta unos US$ 0,034 (precio de diciembre de 2026; [precios actuales](https://aistudio.google.com/docs/pricing)).

## Instalar

1. En esta página, tocá **Code > Download ZIP** y descomprimilo en una carpeta que no vayas a borrar.
2. Abrí `chrome://extensions` y activá **Modo de desarrollador**.
3. Tocá **Cargar descomprimida** y elegí la carpeta `extension`.
4. Recargá las pestañas de tiendas que ya tenías abiertas.

Para actualizarla, reemplazá los archivos en la misma carpeta y tocá recargar en `chrome://extensions`. Si la cargás desde otra carpeta, Chrome la toma como una extensión nueva y empezás sin tus fotos ni tu key.

## Configurar

1. **Mis fotos:** cargá de 1 a 4 fotos tuyas. La principal es la que se edita, así que conviene que sea de cuerpo entero, de frente y con buena luz. Las demás ayudan con el parecido.
2. **Ajustes:** creá una key en [Google AI Studio](https://aistudio.google.com/apikey), pegala y elegí una contraseña para cifrarla.

<img src="docs/ajustes.png" width="320" alt="Pantalla de Ajustes con los campos para la API key y la contraseña">

## Usar

1. En cualquier tienda, pasá el mouse sobre la foto de un producto y tocá **Probármelo**. También podés hacer clic derecho sobre la foto y elegir la misma opción.
2. Si es la primera vez desde que abriste Chrome, escribí tu contraseña en **Ajustes**.
3. Esperá la preview en el panel lateral. Puede tardar hasta un minuto.
4. Si querés, escribí una aclaración, como "con la campera abierta", y tocá **Generar otra**. Cada intento se cobra.

Las últimas 30 previews quedan en **Anteriores**. La preview es una imagen generada con IA: sirve para darte una idea, no para elegir el talle.

## Cómo se protege tu API key

| Situación | Qué pasa con la key |
|---|---|
| Ponés una contraseña | Se guarda cifrada con AES-GCM de 256 bits. La clave de cifrado sale de tu contraseña con PBKDF2-SHA-256 y 600.000 iteraciones. La contraseña no se guarda. |
| No ponés contraseña | No se escribe en el disco. La cargás de nuevo cuando reabrís Chrome. |
| La estás usando | Está descifrada en `chrome.storage.session`, que vive en memoria y se vacía al cerrar Chrome o al tocar **Bloquear**. |

Además:

- Las páginas que visitás no pueden leerla, y tampoco el script que la extensión agrega en ellas.
- Se envía solo a `generativelanguage.googleapis.com`, por HTTPS y en un encabezado, nunca en la URL.
- Después de guardarla, la pantalla muestra únicamente los últimos 4 caracteres.

**Lo que esto no cubre:** mientras la key está desbloqueada, alguien con acceso a tu sesión de la computadora, o un programa malicioso que corra en ella, puede llegar a leerla. Es un límite de cualquier app sin backend. Para reducir el daño posible:

- Usá una key exclusiva para esta extensión, así podés borrarla sin afectar otra cosa.
- Poné un tope de gasto mensual o usá crédito prepago ([facturación de Gemini](https://ai.google.dev/gemini-api/docs/billing)). El tope puede demorar unos minutos en cortar.
- Si sospechás que se filtró, borrala en AI Studio y creá otra.

**Si usaste la versión 0.1.0:** esa versión guardaba la key sin cifrar y Chrome puede conservar restos en el disco. Borrá esa key en AI Studio y creá una nueva.

## Privacidad

- Tus fotos y las previews se guardan **sin cifrar** en tu perfil de Chrome. Podés borrar todo desde **Ajustes**.
- Al generar una preview, Google recibe tus fotos, la imagen y el nombre del producto, el título de la página y tu aclaración.
- El permiso para todos los sitios hace falta para mostrar el botón y descargar la foto del producto en cualquier tienda.
- Usá solo fotos tuyas o de personas que te dieron permiso.

## Código

JavaScript sin dependencias ni paso de build. Todo está en `extension/`:

| Archivo | Qué hace |
|---|---|
| `content.js` | Botón sobre las imágenes |
| `background.js` | Clic derecho y apertura del panel |
| `panel.*` | Probador, fotos y ajustes |
| `vault.js` | Cifrado y bloqueo de la API key |
| `gemini.js` | Modelos, precios, prompt y llamada a la API |
| `images.js` | Descarga y conversión de imágenes |
| `db.js` | Fotos y previews guardadas |
