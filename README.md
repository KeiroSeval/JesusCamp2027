# Jesus Camp 2027

Aplicación web para la organización del campamento, con un portal para
campamentistas y un panel administrativo.

## Funcionalidades

- **Portal del campamentista** (`index.html`): consulta y actualización de datos,
  estado de pagos, envío de comprobantes, carta de compromiso y vista del
  cronograma publicado, con plantillas de cartas y logos de equipo.
- **Panel administrativo** (`admin.html`): inscripciones, participantes y
  equipos, pagos, solicitudes, reportes, usuarios, roles, auditoría,
  cronograma, competencias y gestión del historial de cartas.
- **Importación y exportación CSV** para los módulos que la ofrecen.
- **Competencias** con puntajes por actividad, registro de resultados y
  administración de partidos. En fútbol y vóley, los goles y puntos registrados
  como acciones pueden calcular el marcador al cerrar el partido; los saques
  incorrectos en vóley suman al rival. Los resultados manuales siguen disponibles
  para correcciones e históricos. El registro conserva el partido seleccionado
  y actualiza el marcador parcial sin recargar el módulo.
- **Gráficas de reportes** con agrupación y serie independientes de la tabla,
  selección múltiple de indicadores y permisos para datos financieros y de camas.
- **Proyectos asociados a la iglesia**: JC2027, Escuela de discipulado y el
  portal central Iglesia MRMPH se mantienen como aplicaciones separadas.

## Tecnologías y estructura

- `index.html` y `admin.html` contienen las interfaces del portal y del panel.
- `assets/css/` y `assets/js/` contienen estilos y lógica compartida por cada
  interfaz.
- La aplicación usa HTML, CSS, JavaScript, Tailwind CSS y el cliente de Supabase.
- `manifest.json` describe la aplicación web instalable.
- `database/migrations/` contiene cambios incrementales para la base de datos.

## Base de datos

Las migraciones se aplican manualmente en Supabase; no se ejecutan al abrir la
aplicación. Para conocer el orden y las variantes según el estado de la base,
consulta las instrucciones de [README-AI.md](./README-AI.md).

La migración `20261202_cronograma_visibilidad_y_calificacion.sql` habilita la
visibilidad por actividad para campamentistas y el almacenamiento de resultados
usados para calcular puntajes.

La migración `20261202_gestion_equipos_admin.sql` habilita la asignación masiva
de campamentistas a equipos desde el módulo administrativo. Debe aplicarse
después de las migraciones de capitanes y permisos.

Después aplica `20261203_cartas_logos_edad.sql`. Esta migración agrega
plantillas PDF descargables por edad, un historial de cartas recibidas (incluido
un respaldo de la carta vigente al momento de aplicarla), logos públicos por
equipo y el campo calculado de edad para la información visible a capitanes. Las
versiones de cartas que ya fueron reemplazadas antes de la migración no pueden
recuperarse si sus URL anteriores no se conservaron.

Después aplica `20261204_control_diario_marcacion_manual.sql` para permitir
registrar manualmente ausencias de campamentistas que aparezcan en listas de
actividades. El control diario mantiene la selección al filtrar y buscar.

Los reportes dinámicos del panel usan los campos de inscripción disponibles y
las columnas personalizadas escalares de `inscritos` para roles con
`inscritosVer`. El acceso a métricas financieras continúa bajo `verFinanzas`;
`reportesCrear` controla el guardado de plantillas, y los nuevos permisos
`reportesCamas`, `reportesResponsables` y `reportesExportar` separan el conteo
por categoría con cama, el desglose por responsable asignado y la descarga CSV.
Las consultas del reporte usan funciones RPC que validan `reportesVer`,
`inscritosVer`, `reportesCamas`, `reportesResponsables` y `verFinanzas`, y
limitan los datos identificables, de camas, responsables y pagos que devuelve
cada una. Las plantillas se guardan en Supabase y son compartidas: `reportesVer`
permite consultarlas y `reportesCrear` permite guardarlas y eliminarlas. Quien
solo tenga `reportesVer` puede cargar las plantillas, pero no modificarlas.
`reportesExportar` controla la descarga CSV en el panel; exportar no constituye
una barrera de acceso a datos distinta de los permisos para consultar el
reporte. Para activar las funciones de consulta y el listado de responsables,
aplica
`database/migrations/20261230_jc_permisos_reportes.sql` después de
`20261214_jc_responsables_administrativos.sql`; luego aplica
`database/migrations/20261230_jc_plantillas_reportes_compartidas.sql` para
habilitar el guardado y borrado compartido de plantillas, y después
`database/migrations/20261231_jc_plantillas_reportes_jerarquia_filtros.sql`
para guardar las nuevas jerarquías y filtros en las plantillas. Después, aplica
`database/migrations/20261231_jc_plantillas_reportes_jerarquia_grafica.sql`
para conservar los indicadores, agrupación y serie elegidos para la gráfica.
El constructor permite ordenar varios campos de fila; los filtros por campo se
combinan con AND y admiten igualdad, diferencia y búsqueda de texto contenido. Los usuarios
con permiso de edición pueden importar a Supabase las plantillas antiguas que
todavía tengan guardadas en su navegador. La gráfica puede agrupar y separar en
series usando cualquiera de las dimensiones habilitadas en la tabla del reporte,
sin alterar su jerarquía ni sus columnas; las plantillas compartidas guardan
también esa elección. El editor se abre desde «Crear reporte» o «Editar reporte»,
y la tabla y las gráficas se pueden contraer por separado. En tablas con varios
niveles de fila, las flechas de cada grupo y los controles en sus encabezados
contraen o expanden filas hijas.
Después aplica
`database/migrations/20270101_jc_orden_partidos_y_fuente_reportes.sql` para
ordenar los partidos por fecha y permitir reordenarlos dentro de la misma fecha
(o del grupo sin fecha), además de habilitar las fuentes «Acciones deportivas» y
«Resultados de partidos» en reportes dinámicos. El permiso `competencias`
controla el acceso a esas fuentes y al reordenamiento; las plantillas guardan
también la fuente seleccionada.
El reporte de camas cuenta inscritos cuya categoría tiene `incluye_cama`; no
representa inventario físico ni preinscripciones pendientes. El reporte por
administrador usa `responsable_staff_id`, que es la asignación actual de
seguimiento (“Inscrito por / responsable administrativo”), no un historial
inmutable de quién ejecutó el alta. Los registros históricos sin responsable
quedan como “Sin asignar”.

## Iglesia MRMPH y Escuela de discipulado

Este repositorio contiene aplicaciones web separadas: JC2027 continúa en la
raíz; el portal central está en [iglesia-mrmph/](./iglesia-mrmph/) y la Escuela
de discipulado en [escuela-discipulado/](./escuela-discipulado/). Se pueden
publicar bajo rutas independientes, por ejemplo `/iglesia-mrmph/` y
`/escuela-discipulado/`.

Para activar la identidad y el catálogo compartidos, aplica después de las
migraciones base de JC2027, en este orden:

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

La migración central importa los administradores actuales como cuentas
compartidas; una cuenta SuperAdmin (o, si no existe, la primera cuenta
administrativa) podrá ingresar a Iglesia MRMPH. Las aplicaciones permanecen
separadas: JC2027 en la raíz, el portal central en `iglesia-mrmph/` y la Escuela
en `escuela-discipulado/`.

La migración `20261209_jc_capitan_config_persistencia.sql` restaura la fila
global de configuración de campos visibles si falta y guarda los cambios
mediante upsert.
La migración `20261210_jc_seguimiento_inscritos_staff.sql` agrega el responsable
de seguimiento de cada inscripción y conserva esa asignación al admitir
preinscripciones con cama.
La migración `20261210_jc_gestion_restaurar_configuracion_sin_id.sql` evita
reiniciar una secuencia `id` en tablas que no tienen esa columna al abrir una
gestión anterior.
La migración `20261210_jc_gestion_restaurar_roster_antes_puntajes.sql` restaura
los participantes de actividades antes de puntajes, partidos y eventos, cuyas
validaciones dependen de esa lista.
La migración `20261210_jc_cartas_archivo_omitir_restauracion.sql` evita que la
restauración de inscritos duplique cartas que ya existen en el snapshot
histórico.
La migración `20261210_jc_gestion_reconstruir_roster_desde_actividad.sql`
reconstruye asignaciones de participantes faltantes desde la configuración
histórica de cada actividad antes de restaurar puntajes y partidos.

Todas las plataformas usan usuario y contraseña. Los campamentistas y alumnos
usan el C.I. como usuario y contraseña inicial; administradores y docentes usan
un usuario personalizado y una contraseña inicial definida al crear su cuenta.
Capitanes y campamentistas usan una sola contraseña global; el C.I. es su
contraseña inicial o restablecida y el primer ingreso después de ese cambio
obliga a actualizarla. Administración puede restablecerla desde el directorio
de inscritos o la gestión de capitanes; al ser una identidad compartida, el
cambio afecta también los otros accesos de esa cuenta. El cambio desde
cualquiera de las plataformas actualiza la credencial compartida. En Iglesia
MRMPH se asignan los accesos a cada proyecto; se puede habilitar una identidad
existente para otra plataforma sin duplicar su perfil. Las personas de Escuela
pueden vincularse con inscritos actuales o de gestiones anteriores de JC2027.

La migración de gestiones conserva los datos operativos de cada período y cambia
la gestión activa sin borrar sus respaldos. Reactivar a un campamentista de una
gestión anterior crea una inscripción nueva, sin copiar pagos, equipo ni carta
de compromiso. Al registrar en una nueva gestión, salir del campo C.I. consulta
el historial y permite rellenar los datos personales y de contacto encontrados;
la asignación, categoría y pago se definen para el período actual. La gestión
escolar añade clases, horarios, feriados, asistencia y calificaciones
configurables; estas últimas comienzan en escala 0–100.

La migración de cupos de camas permite marcar categorías que incluyen cama,
definir capacidades separadas para varones y mujeres por gestión y, de forma
opcional (desactivada por defecto), exigir el pago completo aprobado antes de
confirmar una inscripción con cama. Los comprobantes se revisan desde
Pendientes; si el cupo se llena antes de aprobar el pago, el pago aprobado queda
en lista de espera y cuenta como ingreso, pero no reserva cama. Al liberarse un
cupo, administración admite manualmente a la persona. Las nuevas inscripciones
requieren género varón o mujer; los valores históricos no se reclasifican.
La migración de fotos conserva las fotos cargadas durante una preinscripción
cuando esta se aprueba, e incluye la foto al reutilizar datos de una gestión
anterior. El formulario permite cargar una foto al inscribir; la
importación/exportación CSV admite `foto_perfil_url` con una URL pública del
bucket de fotos de este proyecto.

Las tablas centrales y escolares tienen RLS habilitado, acceso directo revocado
y operaciones limitadas a funciones RPC que comprueban identidad, estado de
cuenta y acceso al proyecto. Aplica las migraciones manualmente en Supabase y
verifica primero el orden y el resultado en una base de pruebas.
