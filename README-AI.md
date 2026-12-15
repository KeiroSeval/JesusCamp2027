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
La migración agrega campos de género y foto, autenticación inicial de capitanes,
sesiones de 12 horas, listas de participantes, fechas obligatorias, mínimos de
participantes por equipo en actividades y el cronograma. La migración
`20261209_jc_passwords_unificadas.sql` reemplaza la contraseña local de capitán
por la credencial global compartida con campamentistas. Todos los equipos con
campamentistas asignados se incluyen automáticamente; no se seleccionan por
actividad. Para activar la configuración de campos visibles y los permisos modulares,
aplica también `database/migrations/20261129_permisos_modulares_y_datos_capitan.sql`
después de la migración principal. Luego aplica
`database/migrations/20261129_fecha_hora_cronograma_roles.sql` para que el acceso
de edición del cronograma dependa exclusivamente de los permisos por rol y para
usar el formato visible `dd/mm/yyyy` y horas `HH:mm` de 24 horas. Ninguna
migración se aplica automáticamente.

Al final, aplica
`database/migrations/20261202_cronograma_visibilidad_y_calificacion.sql` para
habilitar la visibilidad individual de actividades del cronograma y guardar los
resultados brutos o el tiempo usado en actividades calificadas. Esta migración
depende de las tablas y funciones creadas por las migraciones anteriores.
Aplica después
`database/migrations/20261202_gestion_equipos_admin.sql` para habilitar la
asignación individual y masiva de campamentistas a equipos desde administración.
La operación requiere el permiso `capitanes` y excluye los registros del staff.

Si la migración principal ya se ejecutó antes de incorporar el mínimo por
equipo, aplica después
`database/migrations/20261129_minimo_participantes_actividad.sql` en lugar de
volver a ejecutar la principal completa, y antes de la migración de permisos
modulares. Aplica después
`database/migrations/20261129_fecha_hora_cronograma_roles.sql` y finalmente
`database/migrations/20261202_cronograma_visibilidad_y_calificacion.sql`, seguida
de `database/migrations/20261202_gestion_equipos_admin.sql`.
Estas actualizaciones son incrementales e indican a PostgREST que recargue el
esquema.

- Asigna género y equipo a cada campamentista antes de habilitarlo como capitán.
  La base de datos impide dos capitanes del mismo género en un equipo.
- Capitanes y campamentistas ingresan con una sola contraseña global: el C.I. es
  la contraseña inicial o restablecida, y el sistema exige cambiarla en el
  siguiente ingreso. Administración puede restablecerla desde el directorio de
  inscritos o la gestión de capitanes; como la identidad es compartida, el cambio
  también afecta los otros accesos de esa cuenta.
- Cada actividad configura su mínimo de participantes por equipo (por defecto
  1); capitanes y administración deben completar ese mínimo antes de habilitar
  puntuaciones, partidos o eventos. El roster deportivo usa estas mismas listas
  centrales.
- El control diario considera participante a quien aparece en al menos una lista
  de ese día. Antes de registrar sanciones deben estar completos los mínimos de
  todos los equipos en las actividades del día. Administración confirma
  manualmente las sanciones: por defecto se descuentan 5 puntos por cada persona
  ausente en todas las actividades; el valor es editable y los descuentos se
  reflejan en el puntaje general.
- Los roles permiten separar la gestión de capitanes, la configuración de datos
  visibles, la gestión de participantes, competencias, auditoría, campos y los
  permisos de ver/editar/configurar el cronograma. Los roles existentes mantienen
  el permiso de competencias como acceso compatible a las listas. Los editores
  individuales previamente asignados al cronograma dejan de autorizar cambios;
  las filas históricas se conservan, pero solo los permisos del módulo Roles
  habilitan lectura, edición y configuración.
- La lista de campos disponibles para capitanes se obtiene del esquema de
  `inscritos`; los campos de credenciales, sesiones y tokens se excluyen siempre.
  Los campos personales/sensibles quedan sin seleccionar por defecto y requieren
  confirmación explícita antes de mostrarse a los capitanes de ese equipo.
- El cronograma se muestra en el portal cuando está publicado; los roles con
  `cronogramaEditar` pueden editar elementos, y los roles con
  `cronogramaConfig` pueden administrar su visibilidad. Ya no se seleccionan
  editores uno por uno.
- Las fechas visibles y editables en todos los módulos usan `dd/mm/yyyy`;
  timestamps usan horas `HH:mm` de 24 horas. El horario se presenta en la zona
  `America/La_Paz`; los valores guardados en Supabase conservan sus tipos y
  formato ISO/base de datos.
- La foto de perfil del directorio administrativo es una columna opcional por
  navegador/cuenta y aparece oculta por defecto.
- Las fotos se almacenan en el bucket público `jc-profile-photos` (JPG, PNG o
  WebP, hasta 3 MB). Por ello, quien tenga su URL puede verlas aunque el perfil
  no permita mostrar fotos a capitanes. Evaluar este alcance de privacidad antes
  de usar fotos reales.

  Aplica al final `database/migrations/20261203_cartas_logos_edad.sql`, después de
  las migraciones de capitanes/permisos y de administración de equipos. La
  migración conserva en `jc_cartas_recibidas` las URL y estados de las cartas
  vigentes al aplicarla; desde entonces archiva cada nueva URL para mantener el
  historial, aunque se sustituya una carta. No se pueden reconstruir versiones
  anteriores que ya fueron sobrescritas y cuyas URL no estén guardadas en otro
  lugar. Las plantillas son PDF independientes para mayores y menores, ambas
  deshabilitadas hasta que administración las cargue y habilite. Las plantillas
  y logos se sirven desde buckets públicos ya usados por la aplicación; verifica
  la configuración de Storage antes de desplegar. Para cartas ya existentes, la
  fecha registrada será la fecha de aplicación de esta migración, ya que el
  esquema anterior no conserva la fecha de carga de la carta.

  La misma migración agrega `edad` como campo calculado, derivado de
  `fecha_nacimiento`, en la configuración de datos visibles a capitanes. No se
  almacena una columna nueva para la edad.

  Aplica después
  `database/migrations/20261204_control_diario_marcacion_manual.sql`. El control
  diario conserva la selección al filtrar o buscar y permite registrar como
  ausencia a un campamentista aunque figure en una lista de actividad. Esta
  migración reemplaza la validación correspondiente de
  `jc_admin_guardar_sanciones_diarias`; requiere las migraciones previas de
  participantes y permisos.

JC2027 comparte la credencial administrativa con Iglesia MRMPH después de
aplicar las migraciones de identidad. Las RPC administrativas validan la cuenta
global y el cambio obligatorio de contraseña, pero las tablas antiguas y los
permisos RLS existentes aún requieren una revisión independiente antes de usar
datos reales.

## Buzón de errores y sugerencias

Aplica al final `database/migrations/20261204_buzon_errores_sugerencias.sql`.
Los campamentistas encuentran **Observaciones y reportes** como módulo en su
perfil; allí solo ven sus reportes pendientes/en revisión y pueden añadir más
hasta el máximo configurado. El panel administrativo separa **Reportar
observaciones** de **Ver y administrar buzón central**, para que un rol pueda
reportar sin acceder a los reportes de otras personas. Quienes tienen acceso
central pueden cambiar estados y configurar el máximo pendiente por usuario
(por defecto 3, entre 1 y 50). Los límites se validan en la base de datos y se
aplican tanto a campamentistas como a administradores. Reportes resueltos o
cerrados dejan de contar para ese límite.

Después de la migración del buzón y de las migraciones previas del cronograma,
aplica `database/migrations/20261204_portal_cronograma_adjuntos.sql`. Agrega
hasta 3 imágenes JPG, PNG o WebP por reporte (máximo 3 MB cada una), y permite
que quienes tienen `cronogramaConfig` configuren el modo **Mostrar solo el
cronograma en Inicio**. En ese modo se ocultan los avisos y resúmenes únicamente
en Inicio; los demás módulos siguen disponibles. Las imágenes están en un bucket
público: cualquier persona que obtenga su URL podrá verlas. Revisa esta
implicación de privacidad y las políticas de Storage antes de desplegar.

## Iglesia MRMPH, identidad global y Escuela de discipulado

Después de las migraciones base de JC2027, aplica estos scripts manualmente en
Supabase y en este orden:

1. `database/migrations/20261206_iglesia_mrmph_central.sql`
2. `database/migrations/20261206_escuela_discipulado.sql`
3. `database/migrations/20261206_jc_gestiones.sql`
4. `database/migrations/20261206_identidad_global_personas.sql`
5. `database/migrations/20261206_escuela_clases_feriados.sql`
6. `database/migrations/20261207_credenciales_globales.sql`
7. `database/migrations/20261207_jc_gestion_cartas_permiso.sql`
8. `database/migrations/20261207_jc_sugerencia_inscrito_gestion.sql`
9. `database/migrations/20261207_jc_cupos_camas.sql`
10. `database/migrations/20261207_jc_fotos_inscritos.sql`
11. `database/migrations/20261209_jc_passwords_unificadas.sql`
12. `database/migrations/20261209_jc_capitan_config_persistencia.sql`
13. `database/migrations/20261210_jc_seguimiento_inscritos_staff.sql`
14. `database/migrations/20261210_jc_gestion_restaurar_configuracion_sin_id.sql`
15. `database/migrations/20261210_jc_gestion_restaurar_roster_antes_puntajes.sql`
16. `database/migrations/20261210_jc_cartas_archivo_omitir_restauracion.sql`
17. `database/migrations/20261210_jc_gestion_reconstruir_roster_desde_actividad.sql`

La central importa administradores existentes, registra proyectos y sincroniza
altas/cambios de administradores JC. La migración de gestiones guarda los datos
operativos por período; el selector guarda la gestión activa y reactiva
campamentistas de períodos anteriores como inscripciones nuevas, sin pagos,
equipo ni carta anterior. La identidad global unifica C.I., nombre, nacimiento y
teléfono entre JC y Escuela. Escuela mantiene sus clases, feriados, asistencia
y calificaciones, y permite importar personas de la gestión JC actual o de una
anterior. Al salir del campo C.I. al inscribir, JC busca una coincidencia en
gestiones anteriores y permite rellenar datos personales y de contacto sin
copiar la asignación del período previo.
La migración `20261209_jc_capitan_config_persistencia.sql` recrea la fila global
de visibilidad si falta y usa upsert al guardar, para que los cambios persistan.
La migración `20261210_jc_seguimiento_inscritos_staff.sql` agrega un responsable
de seguimiento por inscripción y conserva la asignación al admitir
preinscripciones con cama.
La migración `20261210_jc_gestion_restaurar_configuracion_sin_id.sql` protege
la restauración cuando alguna tabla, como `configuracion_sistema`, no tiene
columna `id`.
La migración `20261210_jc_gestion_restaurar_roster_antes_puntajes.sql` carga el
roster de participantes de actividades antes de restaurar puntajes, partidos y
eventos que validan ese roster.
La migración `20261210_jc_cartas_archivo_omitir_restauracion.sql` evita que los
triggers creen cartas duplicadas al recuperar los inscritos de un snapshot.
La migración `20261210_jc_gestion_reconstruir_roster_desde_actividad.sql`
recupera asignaciones faltantes desde `deporte_config.participantes` y las
carga antes de restaurar puntajes y partidos.

La migración `20261207_jc_cupos_camas.sql` debe ejecutarse después de las
migraciones anteriores. Agrega el indicador de cama a las categorías, cupos por
género y gestión, validación de servidor, y el flujo opcional de pago completo
previo con lista de espera y admisión manual. El requisito de pago completo
inicia desactivado; la capacidad se configura desde Categorías. Los pagos
aprobados en espera se incluyen en los ingresos sin reservar cama, y al admitir
a la persona se trasladan a Pagos para evitar duplicarlos. Las inscripciones
nuevas solo aceptan varón o mujer; las gestiones históricas se restauran sin que
las nuevas reglas de género o cupos modifiquen sus datos.
La migración `20261207_jc_fotos_inscritos.sql` conserva la foto adjunta a una
preinscripción cuando se aprueba, y devuelve `foto_perfil_url` al reutilizar
datos históricos. El formulario permite subir una foto al inscribir; CSV
admite `foto_perfil_url` únicamente si apunta al bucket público de fotos de este
proyecto.

Todos usan usuario y contraseña. Campamentistas y alumnos comienzan con C.I.
como usuario y contraseña; el personal usa usuario personalizado y contraseña
inicial asignada. Todos deben cambiarla en su primer ingreso. Las cuentas
globales con accesos seleccionados permiten habilitar a una persona en otra
plataforma sin duplicar la identidad.

Las tablas centrales y escolares usan RLS y las operaciones se exponen mediante
RPC con controles de acceso. La contraseña continúa usando SHA-256 en cliente,
sin derivación adaptativa ni autenticación nativa de Supabase; por ello esta
implementación no reemplaza una migración futura a Supabase Auth. Valida el
orden y el comportamiento en una base de pruebas antes del despliegue.