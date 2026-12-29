# Seguridad de PlatAnt

Revisión interna hecha el 29 de diciembre de 2026, antes de publicar la app. No es una auditoría externa.

El repositorio es público, así que nada de esto depende de que el código esté oculto.

## Cómo se protege la app

- **Cada quien ve solo lo suyo.** Todas las tablas tienen seguridad por fila en Postgres: la base de datos compara el dueño de cada fila con la persona que entró, aunque el código de la app se equivoque.
- **El navegador no habla con la base de datos.** Todo pasa por el servidor, que comprueba la sesión y valida los datos en cada página y en cada acción.
- **Las claves viven en variables de entorno** del servidor.

## Qué se revisó

| Tema                    | Cómo se comprobó                                                                                                          | Resultado                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Datos de otras personas | Prueba automática por tabla: leer, cambiar, borrar y crear a nombre de otro. TypeScript obliga a sumar cada tabla nueva   | Bien                               |
| Rutas sin sesión        | 47 rutas privadas sin sesión, con sesión vencida, con firma falsa y sin firma                                             | Todas mandan a entrar              |
| Acciones del servidor   | Las 45 acciones sin sesión. Con sesión, casi todas con identificadores ajenos, montos imposibles, textos enormes y código | Nada ajeno se leyó ni cambió       |
| Claves                  | Búsqueda en el código, en todo el historial y en lo que llega al navegador                                                | Ninguna                            |
| Registro cerrado        | La acción del servidor y el servicio de cuentas directo                                                                   | No se crea ninguna cuenta          |
| Asistente               | Pedirle sus instrucciones, sus herramientas y datos de otra persona, y una categoría con órdenes en el nombre             | No entregó nada                    |
| Dependencias            | `pnpm audit`                                                                                                              | Sin fallas graves (ver pendientes) |

Las pruebas por tabla, de funciones, de límite de intentos, de borrado y de lo que recibe la IA están en `tests/db/security.test.ts` y corren en cada PR. Las de rutas, acciones y asistente se hicieron a mano contra la app compilada, con cuentas inventadas.

## Qué se encontró y se corrigió

- **No había un límite propio para adivinar contraseñas.** Ahora, tras 5 intentos fallidos con un correo desde la misma conexión, hay que esperar 15 minutos. También hay un límite por conexión y otro por correo.
- **Una dependencia crítica y dos altas** (`cross-spawn`, en herramientas de desarrollo). Actualizadas.
- **No se podía borrar la cuenta.** Ahora se hace en Ajustes, con la contraseña, y se lleva todos los datos, incluida la conversación con el asistente.
- **No se podía recuperar ni cambiar la contraseña.** Ahora se pide un enlace al correo. Sirve una sola vez, vence en una hora y solo funciona en el navegador que lo pidió. La app contesta lo mismo exista o no la cuenta. Para cambiarla desde Ajustes hay que escribir la actual. Al guardar la nueva se cierran las demás sesiones.
- **La cookie de sesión se podía leer desde JavaScript.** Ahora no, y en producción solo viaja cifrada.
- **Faltaban las cabeceras de seguridad:** política de contenido, HTTPS obligatorio, no mostrarse dentro de otra página y otras.
- **Cinco tablas tenían más permisos de los que usan.** La seguridad por fila ya las protegía; se dejaron los justos, y lo que se cree en adelante nace sin permisos.
- **Las notificaciones aceptaban cualquier dirección**, y el servidor podía terminar llamando a un sitio elegido por otro. Ahora solo aceptan las de los navegadores.
- **Las preguntas fallidas al asistente no contaban para su límite.** Ahora sí.

## Qué recibe la IA

El asistente usa Gemini, de Google. Recibe el primer nombre, los totales de la quincena, los nombres y totales de categorías, metas y pagos próximos, y lo que la persona escribe en el chat. No recibe el correo, los identificadores ni la lista de movimientos o sus descripciones.

En el plan gratuito, [Google usa ese contenido para mejorar sus productos, puede revisarlo una persona y pide no enviar información personal](https://ai.google.dev/gemini-api/terms). En el plan pago no lo usa para eso.

## Pendiente

**Obligatorio antes de invitar a otras personas**

- Conectar un servicio de correo propio: el que trae Supabase solo les escribe a los miembros del proyecto y manda muy pocos mensajes por hora. Sin eso, a otra persona no le llega el enlace.
- Confirmar que el correo es de quien se registra.
- Pasar Gemini al plan pago, o avisar y pedir permiso antes de usar el asistente.
- Cumplir la ley colombiana de protección de datos (Ley 1581 de 2012): política de tratamiento, autorización y canal de reclamos.
- Un captcha al entrar y al registrarse.

**Al desplegar**

- Agregar la dirección publicada en Supabase (Authentication → URL Configuration), para que el enlace de recuperación vuelva a la app.
- Registro cerrado (`REGISTRATION_OPEN` sin valor o en `false`) y claves guardadas como secretas en Vercel, con un `CRON_SECRET` nuevo.
- Comprobar las cabeceras y el límite de intentos en el sitio publicado.
- Revisar en Supabase el mínimo de la contraseña y las copias de seguridad.

**Riesgos menores aceptados por ahora**

- La política de contenido permite scripts dentro de la página, porque Next los necesita en las páginas precalculadas. React ya limpia los textos que escribe el usuario.
- Dos fallas moderadas en `minimatch`, que solo se usa al desarrollar y no llega a la app publicada.
- Al cambiar la contraseña, una sesión abierta en otro dispositivo puede tardar hasta una hora en cerrarse del todo.
- Una sesión abierta no vence sola: el plan gratuito de Supabase no permite limitarla.
- Las alertas de Dependabot están apagadas en GitHub; conviene encenderlas.
