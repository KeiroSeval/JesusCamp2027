# JesusCamp2027

## Seguridad antes de publicar

El portal usa Supabase directamente desde el navegador. Las validaciones de esta interfaz ayudan a evitar errores y contenido malicioso, pero no sustituyen controles del servidor. Antes de usar datos reales:

- Activa y prueba políticas RLS en todas las tablas. No confíes en los permisos visuales del panel: solo las políticas de Supabase pueden impedir consultas o cambios no autorizados.
- Sustituye el acceso administrativo propio basado en SHA-256 por Supabase Auth y aplica las operaciones de administración mediante políticas asociadas a usuarios autenticados. SHA-256 sin sal ni derivación de clave no es un almacenamiento seguro de contraseñas; solicita a cada administrador que restablezca su contraseña al migrar.
- Restringe los buckets `cartas` y `comprobantes` y guárdalos como privados. El portal actual usa URL públicas; cambiar a buckets privados requiere implementar URLs firmadas con autorización y actualizar la forma de visualizarlas.
- Limita la búsqueda pública de participantes: el C.I. por sí solo no acredita identidad y los datos personales, financieros y de menores no deben quedar expuestos por políticas de lectura pública. Usa un mecanismo de acceso verificado en el servidor.
- Mantén únicamente la clave publicable/anon en el frontend; nunca agregues una clave `service_role`. Configura HTTPS y cabeceras de seguridad (incluida una Content Security Policy) en el hosting.

La configuración SQL, RLS, Auth y Storage de Supabase no está incluida en este repositorio, por lo que debe revisarse y desplegarse por separado.

RULETA EN ORDEN DE:
- ATLETA
- ESTRATEGA 
- ARTISTA
- GENERAL

## Capitanes, participantes y cronograma

Antes de publicar los cambios, ejecutar en Supabase SQL Editor:
`database/migrations/20261129_campamento_capitanes_actividades.sql`.
La migración agrega campos de género y foto, autenticación de capitanes con
contraseñas bcrypt, sesiones de 12 horas, listas de participantes, fechas
obligatorias, mínimos de participantes por equipo en actividades y el cronograma.
Todos los equipos con campamentistas asignados se incluyen automáticamente; no
se seleccionan por actividad. Para activar la configuración de campos visibles,
los permisos modulares, y acceso separado de lectura/edición al cronograma,
aplica también `database/migrations/20261129_permisos_modulares_y_datos_capitan.sql`
después de la migración principal. Ninguna migración se aplica automáticamente.

Si la migración principal ya se ejecutó antes de incorporar el mínimo por
equipo, aplica después
`database/migrations/20261129_minimo_participantes_actividad.sql` en lugar de
volver a ejecutar la principal completa, y antes de la migración de permisos
modulares. Esta actualización es incremental e indica a PostgREST que recargue
el esquema.

- Asigna género y equipo a cada campamentista antes de habilitarlo como capitán.
  La base de datos impide dos capitanes del mismo género en un equipo.
- La contraseña inicial/restablecida es el C.I.; el sistema exige cambiarla en el
  primer ingreso. Cada actividad configura su mínimo de participantes por equipo
  (por defecto 1); capitanes y administración deben completar ese mínimo antes de
  habilitar puntuaciones, partidos o eventos. El roster deportivo usa estas mismas
  listas centrales.
- El control diario considera participante a quien aparece en al menos una lista
  de ese día. Antes de registrar sanciones deben estar completos los mínimos de
  todos los equipos en las actividades del día. Administración confirma
  manualmente las sanciones: por defecto se descuentan 5 puntos por cada persona
  ausente en todas las actividades; el valor es editable y los descuentos se
  reflejan en el puntaje general.
- Los roles permiten separar la gestión de capitanes, la configuración de datos
  visibles, la gestión de participantes, competencias, auditoría, campos y los
  permisos de ver/editar/configurar el cronograma. Los roles existentes mantienen
  el permiso de competencias como acceso compatible a las listas.
- La lista de campos disponibles para capitanes se obtiene del esquema de
  `inscritos`; los campos de credenciales, sesiones y tokens se excluyen siempre.
  Los campos personales/sensibles quedan sin seleccionar por defecto y requieren
  confirmación explícita antes de mostrarse a los capitanes de ese equipo.
- El cronograma se muestra en el portal cuando está publicado; los roles con
  `cronogramaEditar` pueden editar elementos, y los roles con
  `cronogramaConfig` pueden administrar su visibilidad y editores. Se conserva
  el acceso de los editores asignados previamente.
- La foto de perfil del directorio administrativo es una columna opcional por
  navegador/cuenta y aparece oculta por defecto.
- Las fotos se almacenan en el bucket público `jc-profile-photos` (JPG, PNG o
  WebP, hasta 3 MB). Por ello, quien tenga su URL puede verlas aunque el perfil
  no permita mostrar fotos a capitanes. Evaluar este alcance de privacidad antes
  de usar fotos reales.

Esta aplicación todavía usa el acceso administrativo propio con SHA-256 en el
navegador. Las funciones de esta migración comprueban esa credencial para las
operaciones administrativas, pero no sustituyen una migración completa a
Supabase Auth, ni las políticas RLS ya revisadas en las tablas antiguas. Revisar
las políticas y la configuración de Storage en un entorno de prueba antes del
despliegue productivo.