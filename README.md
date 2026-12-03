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
  administración de partidos.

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
