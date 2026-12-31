const SUPABASE_URL = 'https://bpwsdgkafjnsgfilbfgg.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJwd3NkZ2thZmpuc2dmaWxiZmdnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTIxODM1NzUsImV4cCI6MjEwNzc1OTU3NX0.rnSg8vNFpAuwNfECYwfyynERKwv3CJ7CGZRhAKbyDDM';

const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let usuarioActual = null;
let cuentaGlobalActual = null;
let hashContrasenaGlobal = null;
let pendientePrimerIngreso = false;
let solicitudValidacionCupoCamaPortal = 0;
let configuracionCamposInscripcionPortal = crearConfiguracionCamposInscripcionPredeterminada();
const CELULAS_PREDEFINIDAS = [
    'Alfa y Omega', 'Armadura de Dios', 'Beth Shalom', 'Ejercito de Dios', 'Gaditas',
    'Generación de Fuego', 'Getsemaní', 'Hijas del Rey', 'Talita Cumi', 'Segadores', 'Ninguna'
];
const TIPOS_ARCHIVO_ADMITIDOS = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

function validarArchivo(file) {
    if (!file || !TIPOS_ARCHIVO_ADMITIDOS.includes(file.type)) {
        alert('Selecciona una imagen PNG, JPG, WebP o un documento PDF.');
        return false;
    }
    if (file.size > 10 * 1024 * 1024) {
        alert('El archivo supera el límite de 10 MB.');
        return false;
    }
    return true;
}

function nombreArchivoAleatorio(file) {
    const extensionPorTipo = {
        'image/jpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp',
        'application/pdf': 'pdf'
    };
    return `${crypto.randomUUID()}.${extensionPorTipo[file.type]}`;
}

function escaparHtml(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, caracter => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[caracter]);
}

function urlArchivoSegura(valor) {
    try {
        const url = new URL(valor);
        return url.protocol === 'https:' && url.origin === new URL(SUPABASE_URL).origin
            ? url.href
            : '';
    } catch {
        return '';
    }
}

function inicializarSelectoresCelula() {
    const opciones = CELULAS_PREDEFINIDAS.map(celula => `<option value="${celula}">${celula}</option>`).join('');
    document.querySelectorAll('.select-celula').forEach(select => {
        select.innerHTML = `<option value="">-- Seleccione Célula --</option>${opciones}<option value="Otra">Otra</option>`;
    });
}

function actualizarCampoOtraCelula(select, inputId) {
    const input = document.getElementById(inputId);
    const esOtra = select.value === 'Otra';
    input.classList.toggle('hidden', !esOtra);
    input.required = esOtra;
}

function asignarCelula(selectId, inputId, valor) {
    const select = document.getElementById(selectId);
    const input = document.getElementById(inputId);
    const celula = valor || '';
    const esPredefinida = CELULAS_PREDEFINIDAS.includes(celula);

    select.value = esPredefinida ? celula : (celula ? 'Otra' : '');
    input.value = esPredefinida ? '' : celula;
    actualizarCampoOtraCelula(select, inputId);
}

function obtenerCelula(selectId, inputId) {
    const select = document.getElementById(selectId);
    return select.value === 'Otra'
        ? document.getElementById(inputId).value.trim()
        : select.value;
}

inicializarSelectoresCelula();
let tiposInscripcionVisibles = [];

function formatearFechaLatina(fechaStr) {
    return formatearFechaDDMMYYYY(fechaStr);
}

function convertirFechaNacimientoISO(valor) {
    return convertirFechaDDMMYYYYaISO(valor);
}

function calcularEdad(fechaISO) {
    const [anio, mes, dia] = fechaISO.split('-').map(Number);
    const hoy = new Date();
    let edad = hoy.getFullYear() - anio;
    if (hoy.getMonth() + 1 < mes || (hoy.getMonth() + 1 === mes && hoy.getDate() < dia)) edad--;
    return edad;
}

function actualizarVistaFechaNacimiento() {
    const rawVal = document.getElementById('usrFechaNac').value.trim();
    const edadInput = document.getElementById('usrEdadText');
    const fechaISO = convertirFechaNacimientoISO(rawVal);

    if (!rawVal) {
        edadInput.value = '';
        actualizarVisibilidadTutorPortal();
        return;
    }
    if (!fechaISO) {
        edadInput.value = 'Usa dd/mm/yyyy';
        actualizarVisibilidadTutorPortal();
        return;
    }

    const edad = calcularEdad(fechaISO);
    edadInput.value = `${edad} años`;
    actualizarVisibilidadTutorPortal(edad < 18);
}

async function cargarConfiguracionCamposInscripcionPortal() {
    const { data, error } = await db.from('configuracion_sistema')
        .select('valor')
        .eq('clave', CLAVE_CONFIG_CAMPOS_INSCRIPCION)
        .maybeSingle();
    if (error) throw new Error(error.message);
    configuracionCamposInscripcionPortal = normalizarConfiguracionCamposInscripcion(data?.valor ?? null);
}

function aplicarConfiguracionCamposPortal() {
    for (const campo of CAMPOS_CONFIGURABLES_INSCRIPCION) {
        const superficie = campo.portal;
        const config = obtenerConfiguracionCampoInscripcion(
            configuracionCamposInscripcionPortal,
            campo.key,
            'portal'
        );
        const wrapper = document.getElementById(superficie.wrapper);
        const input = superficie.input ? document.getElementById(superficie.input) : null;
        if (wrapper) wrapper.classList.toggle('hidden', !config.visible);
        if (input) {
            const obligatorio = config.visible && config.required;
            input.required = obligatorio && campo.key !== 'foto_perfil_url';
            const label = document.querySelector(`label[for="${superficie.input}"]`);
            actualizarIndicadorCampoObligatorioPortal(label, obligatorio);
        }
    }

    const fechaVisible = obtenerConfiguracionCampoInscripcion(
        configuracionCamposInscripcionPortal,
        'fecha_nacimiento',
        'portal'
    ).visible;
    document.getElementById('portalCampoEdad').classList.toggle('hidden', !fechaVisible);
    const configFoto = obtenerConfiguracionCampoInscripcion(
        configuracionCamposInscripcionPortal,
        'foto_perfil_url',
        'portal'
    );
    actualizarIndicadorCampoObligatorioPortal(
        document.getElementById('tituloFotoPerfil'),
        configFoto.visible && configFoto.required
    );
    actualizarVisibilidadTutorPortal();
}

function actualizarIndicadorCampoObligatorioPortal(label, obligatorio) {
    if (!label) return;
    let indicador = label.querySelector('[data-indicador-obligatorio]');
    if (obligatorio && !indicador) {
        indicador = document.createElement('span');
        indicador.dataset.indicadorObligatorio = 'true';
        indicador.textContent = ' *';
        label.append(indicador);
    } else if (!obligatorio && indicador) {
        indicador.remove();
    }
}

function actualizarVisibilidadTutorPortal(esMenorCalculado) {
    const configNombre = obtenerConfiguracionCampoInscripcion(configuracionCamposInscripcionPortal, 'tutor_nombre', 'portal');
    const configTelefono = obtenerConfiguracionCampoInscripcion(configuracionCamposInscripcionPortal, 'tutor_telefono', 'portal');
    const esMenor = esMenorCalculado ?? !!usuarioActual?.es_menor;
    for (const [config, id] of [
        [configNombre, 'usrTutorNombre'],
        [configTelefono, 'usrTutorTel']
    ]) {
        const input = document.getElementById(id);
        input.required = esMenor && config.visible && config.required;
        actualizarIndicadorCampoObligatorioPortal(
            document.querySelector(`label[for="${id}"]`),
            input.required
        );
    }
    document.getElementById('secMenorEdad').classList.toggle(
        'hidden',
        !esMenor || (!configNombre.visible && !configTelefono.visible)
    );
}

async function optimizarYComprimirImagen(archivo, maxDimension = 1600, calidad = 0.8) {
    if (!archivo.type.startsWith('image/')) return archivo;

    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.readAsDataURL(archivo);
        reader.onload = (e) => {
            const img = new Image();
            img.src = e.target.result;
            img.onload = () => {
                let width = img.width;
                let height = img.height;

                if (width > maxDimension || height > maxDimension) {
                    if (width > height) {
                        height = Math.round((height * maxDimension) / width);
                        width = maxDimension;
                    } else {
                        width = Math.round((width * maxDimension) / height);
                        height = maxDimension;
                    }
                }

                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);

                canvas.toBlob((blob) => {
                    if (!blob) return resolve(archivo);
                    const compressedFile = new File([blob], archivo.name.replace(/\.[^/.]+$/, ".jpg"), {
                        type: 'image/jpeg',
                        lastModified: Date.now()
                    });
                    resolve(compressedFile);
                }, 'image/jpeg', calidad);
            };
            img.onerror = () => resolve(archivo);
        };
        reader.onerror = () => resolve(archivo);
    });
}

async function cargarTiposInscripcionPublicos() {
    const { data } = await db.from('tipos_inscripcion')
        .select('*')
        .eq('es_visible', true)
        .order('precio', { ascending: false });

    tiposInscripcionVisibles = data || [];

    const selectUser = document.getElementById('usrTipoInscripcion');
    if (selectUser) {
        selectUser.innerHTML = '<option value="">-- Seleccionar --</option>';
        tiposInscripcionVisibles.forEach(t => {
            let camaTag = t.incluye_cama ? ' (Incluye cama)' : '';
            let label = t.es_manual ? `${t.nombre} (Precio personalizado)${camaTag}` : `${t.nombre} (Bs ${t.precio})${camaTag}`;
            selectUser.innerHTML += `<option value="${escaparHtml(t.id)}">${escaparHtml(label)}</option>`;
        });
    }
}

async function validarCupoCamaPortal(mostrarAlerta = true) {
    const solicitud = ++solicitudValidacionCupoCamaPortal;
    const select = document.getElementById('usrTipoInscripcion');
    const estado = document.getElementById('usrTipoInscripcionCamasEstado');
    const categoria = tiposInscripcionVisibles.find(tipo => String(tipo.id) === String(select.value));
    if (!categoria?.incluye_cama || String(select.value) === String(usuarioActual?.tipo_inscripcion_id || '')) {
        estado.textContent = '';
        return true;
    }

    const genero = usuarioActual?.genero;
    if (!['varon', 'mujer'].includes(genero)) {
        if (mostrarAlerta) alert('No se puede solicitar una categoría con cama porque el perfil no tiene género varón o mujer.');
        select.value = String(usuarioActual?.tipo_inscripcion_id || '');
        return false;
    }
    try {
        const { data, error } = await db.rpc('jc_camas_estado_publico', { p_genero: genero });
        if (error) throw new Error(error.message);
        if (!data || typeof data !== 'object') throw new Error('La base de datos devolvió un estado de cupos inválido.');
        if (solicitud !== solicitudValidacionCupoCamaPortal || select.value !== String(categoria.id)) return false;
        const categoriaActual = tiposInscripcionVisibles.find(
            tipo => String(tipo.id) === String(usuarioActual?.tipo_inscripcion_id || '')
        );
        const ocupadasTrasCambio = categoriaActual?.incluye_cama && usuarioActual.genero === genero
            ? Math.max(0, Number(data.ocupadas) - 1)
            : Number(data.ocupadas);
        const disponibleTrasCambio = !data.configurada || ocupadasTrasCambio < Number(data.capacidad);
        if (!disponibleTrasCambio) {
            estado.textContent = 'Cupo completo para el género seleccionado.';
            if (mostrarAlerta) alert('No se puede elegir esta modalidad: los cupos de camas para tu género están completos.');
            select.value = String(usuarioActual?.tipo_inscripcion_id || '');
            return false;
        }
        estado.textContent = data.configurada
            ? `Camas restantes tras esta solicitud: ${Math.max(0, Number(data.capacidad) - ocupadasTrasCambio)} de ${data.capacidad} (ocupadas: ${ocupadasTrasCambio}).`
            : 'La capacidad de camas aún no está configurada; la solicitud podrá continuar sin límite.';
        if (data.pago_completo_obligatorio) {
            estado.textContent += ' La inscripción solo se confirmará cuando administración apruebe el pago completo.';
        }
        return true;
    } catch (error) {
        if (solicitud !== solicitudValidacionCupoCamaPortal) return false;
        console.error('Error consultando disponibilidad de camas desde el portal:', error);
        estado.textContent = `No se pudo validar la disponibilidad: ${error.message}`;
        if (mostrarAlerta) alert(`No se pudo validar el cupo de camas: ${error.message}`);
        select.value = String(usuarioActual?.tipo_inscripcion_id || '');
        return false;
    }
}

document.getElementById('usrTipoInscripcion').addEventListener('change', () => validarCupoCamaPortal());

function cambiarPestanaPerfil(tab) {
    const nombreTab = tab.charAt(0).toUpperCase() + tab.slice(1);
    const panel = document.getElementById(`tabUsr${nombreTab}`);
    if (!panel) return;

    document.querySelectorAll('.tab-usr-content').forEach(c => c.classList.add('hidden'));
    document.querySelectorAll('.tab-usr-btn').forEach(b => {
        b.removeAttribute('aria-current');
    });

    const btn = document.getElementById(`btnTab${nombreTab}`);
    if (btn) btn.setAttribute('aria-current', 'page');

    panel.classList.remove('hidden');
    if (tab === 'sugerencias') cargarSugerenciasCampamentista();
    const workspace = document.getElementById('portalWorkspace');
    if (workspace && window.matchMedia('(max-width: 767px)').matches && !workspace.classList.contains('sidebar-collapsed')) {
        establecerPortalSidebarVisible(false);
    }
}

function renderizarAdvertenciasResumen(advertencias) {
    const contenedor = document.getElementById('listaAdvertenciasResumen');
    if (!contenedor) return;
    if (!advertencias.length) {
        contenedor.innerHTML = `
            <div class="flex items-start gap-3 rounded-xl border border-green-200 bg-green-50 p-4">
                <i class="fa-solid fa-circle-check mt-0.5 text-green-700" aria-hidden="true"></i>
                <p class="text-xs font-semibold text-green-900">No tienes pendientes de carta, comprobantes ni datos obligatorios.</p>
            </div>`;
        return;
    }

    contenedor.innerHTML = advertencias.map(advertencia => `
        <article class="flex flex-col gap-3 rounded-xl border ${advertencia.borde} ${advertencia.fondo} p-4 sm:flex-row sm:items-center sm:justify-between">
            <div class="flex min-w-0 items-start gap-3">
                <i class="${advertencia.icono} mt-0.5" aria-hidden="true"></i>
                <div class="min-w-0">
                    <h4 class="text-sm font-bold ${advertencia.tituloClase}">${escaparHtml(advertencia.titulo)}</h4>
                    <p class="mt-1 text-xs ${advertencia.textoClase}">${escaparHtml(advertencia.detalle)}</p>
                </div>
            </div>
            <button type="button" onclick="cambiarPestanaPerfil('${advertencia.tab}')"
                class="shrink-0 rounded-lg border ${advertencia.botonClase} px-3 py-2 text-xs font-bold">
                ${escaparHtml(advertencia.accion)}
            </button>
        </article>`).join('');
}

function actualizarBannerSaldoPortal(costoTotal, totalAprobado, errorPagos) {
    const banner = document.getElementById('bannerSaldoPortal');
    const icono = document.getElementById('iconoSaldoPortal');
    const titulo = document.getElementById('tituloSaldoPortal');
    const texto = document.getElementById('textoSaldoPortal');
    const boton = document.getElementById('btnSaldoPortal');
    if (!banner || !icono || !titulo || !texto || !boton) return;

    banner.classList.remove('border-green-200', 'bg-green-50', 'border-amber-300', 'bg-amber-50', 'border-gray-300', 'bg-gray-50');
    if (errorPagos) {
        banner.classList.add('border-gray-300', 'bg-gray-50');
        icono.className = 'fa-solid fa-circle-exclamation mt-0.5 text-xl text-gray-600';
        titulo.className = 'font-bold text-gray-900';
        titulo.textContent = 'No se pudo verificar tu saldo';
        texto.className = 'mt-1 text-xs text-gray-700';
        texto.textContent = 'Revisa tu historial de pagos e inténtalo nuevamente más tarde.';
        boton.textContent = 'Ver historial';
        boton.className = 'shrink-0 rounded-xl bg-gray-800 px-4 py-2.5 text-xs font-bold text-white';
        boton.onclick = () => cambiarPestanaPerfil('historial');
        return;
    }

    const saldo = Math.max(0, Number(costoTotal) - Number(totalAprobado));
    if (saldo > 0) {
        banner.classList.add('border-amber-300', 'bg-amber-50');
        icono.className = 'fa-solid fa-wallet mt-0.5 text-xl text-amber-700';
        titulo.className = 'font-bold text-amber-900';
        titulo.textContent = `Aún tienes un saldo pendiente de Bs ${saldo.toFixed(2)}`;
        texto.className = 'mt-1 text-xs text-amber-900';
        texto.textContent = 'Solo se descuentan los pagos aprobados. Los comprobantes en revisión todavía no se cuentan como abonados.';
        boton.textContent = 'Subir comprobante';
        boton.className = 'shrink-0 rounded-xl bg-amber-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-amber-800';
        boton.onclick = () => cambiarPestanaPerfil('pago');
        return;
    }

    banner.classList.add('border-green-200', 'bg-green-50');
    icono.className = 'fa-solid fa-circle-check mt-0.5 text-xl text-green-700';
    titulo.className = 'font-bold text-green-900';
    titulo.textContent = '¡Pagaste la totalidad de tu inscripción!';
    texto.className = 'mt-1 text-xs text-green-800';
    texto.textContent = 'Tu saldo actual es Bs 0.00. Puedes consultar el detalle en tu historial de pagos.';
    boton.textContent = 'Ver historial';
    boton.className = 'shrink-0 rounded-xl bg-green-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-green-800';
    boton.onclick = () => cambiarPestanaPerfil('historial');
}

function establecerPortalSidebarVisible(visible) {
    const workspace = document.getElementById('portalWorkspace');
    const main = document.querySelector('.portal-main');
    const boton = document.getElementById('btnTogglePortalSidebar');
    const sidebar = document.getElementById('portalSidebar');
    const backdrop = document.getElementById('portalSidebarBackdrop');
    if (!workspace || !boton || !sidebar || !backdrop) return;

    const movil = window.matchMedia('(max-width: 767px)').matches;
    workspace.classList.toggle('sidebar-collapsed', !visible);
    if (main) main.classList.toggle('portal-main--workspace', visible && !movil);
    boton.setAttribute('aria-expanded', String(visible));
    boton.setAttribute('aria-label', visible ? 'Ocultar menú' : 'Abrir menú de módulos');
    boton.querySelector('i')?.classList.toggle('fa-bars', !visible);
    boton.querySelector('i')?.classList.toggle('fa-xmark', visible);
    sidebar.setAttribute('aria-hidden', String(!visible));
    sidebar.inert = !visible;
    backdrop.hidden = !visible || !movil;
}

function togglePortalSidebar() {
    const boton = document.getElementById('btnTogglePortalSidebar');
    const visible = boton?.getAttribute('aria-expanded') === 'true';
    establecerPortalSidebarVisible(!visible);
}

function regresarInicio() {
    if (typeof cerrarSesionCapitanPortal === 'function') cerrarSesionCapitanPortal(false);
    cerrarCambioContrasenaPortal();
    usuarioActual = null;
    cuentaGlobalActual = null;
    hashContrasenaGlobal = null;
    pendientePrimerIngreso = false;
    document.getElementById('inputCI').value = '';
    document.getElementById('inputPasswordCampamentista').value = '';
    document.getElementById('secPerfil').classList.add('hidden');
    document.getElementById('cambioPasswordInicial').classList.add('hidden');
    document.getElementById('secCronogramaPublico')?.classList.add('hidden');
    document.getElementById('listaCronogramaPublico')?.replaceChildren();
    establecerPortalSidebarVisible(false);
    document.getElementById('btnTogglePortalSidebar').classList.add('hidden');
    document.getElementById('btnTabCapitan').classList.add('hidden');
    cambiarPestanaPerfil('carta');
    document.getElementById('secBusqueda').classList.remove('hidden');
    document.getElementById('btnNavAdmin').classList.remove('hidden');
    document.getElementById('btnNavInicio').classList.add('hidden');
}

async function hashPasswordPortal(password) {
    const bytes = new TextEncoder().encode(password);
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function buscarCampamentista() {
    const ciInput = document.getElementById('inputCI').value.trim();
    const password = document.getElementById('inputPasswordCampamentista').value;
    const mensaje = document.getElementById('msgBusqueda');
    if (!/^[a-zA-Z0-9.-]{4,24}$/.test(ciInput)) {
        mensaje.textContent = 'Ingresa un C.I. válido de 4 a 24 caracteres.';
        mensaje.classList.remove('hidden');
        return;
    }
    if (!password) {
        mensaje.textContent = 'Ingresa tu contraseña para continuar.';
        mensaje.classList.remove('hidden');
        return;
    }

    const passwordHash = await hashPasswordPortal(password);
    const { data: cuenta, error: loginError } = await db.rpc('im_login', {
        p_usuario: ciInput,
        p_password_hash: passwordHash
    });
    const accesoJC = cuenta?.accesos?.find(acceso => acceso.proyecto_clave === 'jc2027');
    if (loginError || !cuenta?.id) {
        if (loginError) {
            console.error('Error iniciando sesión en JC2027:', loginError);
            mensaje.textContent = loginError.message === 'Usuario o contraseña incorrectos.'
                ? 'Usuario o contraseña incorrectos.'
                : 'No se pudo validar el acceso. Revisa tu conexión e inténtalo nuevamente.';
        } else {
            mensaje.textContent = 'Usuario o contraseña incorrectos.';
        }
        mensaje.classList.remove('hidden');
        return;
    }
    if (!accesoJC) {
        mensaje.textContent = 'Tu cuenta no tiene acceso a JC2027.';
        mensaje.classList.remove('hidden');
        return;
    }

    cuentaGlobalActual = cuenta;
    hashContrasenaGlobal = passwordHash;
    if (cuenta.debe_cambiar_password) {
        pendientePrimerIngreso = true;
        document.getElementById('secBusqueda').classList.add('hidden');
        document.getElementById('cambioPasswordInicial').classList.remove('hidden');
        document.getElementById('btnNavAdmin').classList.add('hidden');
        mensaje.classList.add('hidden');
        return;
    }

    await completarIngresoCampamentista(ciInput, mensaje);
}

async function guardarCambioPasswordInicialPortal() {
    const mensaje = document.getElementById('mensajeCambioPasswordInicial');
    const nueva = document.getElementById('nuevaPasswordInicial').value;
    const repetir = document.getElementById('repetirPasswordInicial').value;
    if (!cuentaGlobalActual || !hashContrasenaGlobal || !pendientePrimerIngreso) {
        mensaje.textContent = 'La sesión expiró. Vuelve a ingresar.';
        return;
    }
    if (nueva.length < 12 || nueva.length > 128) {
        mensaje.textContent = 'La contraseña debe tener entre 12 y 128 caracteres.';
        return;
    }
    if (nueva !== repetir) {
        mensaje.textContent = 'Las contraseñas no coinciden.';
        return;
    }
    const passwordNuevoHash = await hashPasswordPortal(nueva);
    const { error } = await db.rpc('im_cambiar_password', {
        p_usuario_id: cuentaGlobalActual.id,
        p_password_hash_actual: hashContrasenaGlobal,
        p_password_hash_nueva: passwordNuevoHash
    });
    if (error) {
        console.error('Error cambiando la contraseña inicial:', error);
        mensaje.textContent = error.message || 'No se pudo cambiar la contraseña.';
        return;
    }
    hashContrasenaGlobal = passwordNuevoHash;
    pendientePrimerIngreso = false;
    document.getElementById('cambioPasswordInicial').classList.add('hidden');
    await completarIngresoCampamentista(
        document.getElementById('inputCI').value.trim(),
        document.getElementById('msgBusqueda')
    );
}

function abrirCambioContrasenaPortal() {
    const modal = document.getElementById('modalCambiarContrasenaPortal');
    modal.classList.remove('hidden');
    modal.classList.add('flex');
}

function cerrarCambioContrasenaPortal() {
    const modal = document.getElementById('modalCambiarContrasenaPortal');
    modal.classList.add('hidden');
    modal.classList.remove('flex');
    document.getElementById('formCambiarContrasenaPortal').reset();
    document.getElementById('mensajeCambiarContrasenaPortal').textContent = '';
}

async function guardarCambioContrasenaPortal(event) {
    event.preventDefault();
    const mensaje = document.getElementById('mensajeCambiarContrasenaPortal');
    const actual = document.getElementById('passwordActualPortal').value;
    const nueva = document.getElementById('passwordNuevaPortal').value;
    if (nueva.length < 12 || nueva.length > 128) {
        mensaje.textContent = 'La contraseña debe tener entre 12 y 128 caracteres.';
        return;
    }
    if (nueva !== document.getElementById('passwordNuevaRepetirPortal').value) {
        mensaje.textContent = 'Las contraseñas nuevas no coinciden.';
        return;
    }
    const actualHash = await hashPasswordPortal(actual);
    const nuevaHash = await hashPasswordPortal(nueva);
    const { error } = await db.rpc('im_cambiar_password', {
        p_usuario_id: cuentaGlobalActual?.id,
        p_password_hash_actual: actualHash,
        p_password_hash_nueva: nuevaHash
    });
    if (error) {
        console.error('Error cambiando la contraseña global:', error);
        mensaje.textContent = error.message || 'No se pudo cambiar la contraseña.';
        return;
    }
    hashContrasenaGlobal = nuevaHash;
    cerrarCambioContrasenaPortal();
    alert('La contraseña se actualizó para todas las plataformas.');
}

async function completarIngresoCampamentista(ciInput, mensaje) {
    const verificacionCapitan = await db.rpc('jc_capitan_requiere_password', { p_ci: ciInput });
    if (verificacionCapitan.error) {
        console.error('Error verificando el acceso de capitán:', verificacionCapitan.error);
        mensaje.textContent = 'No se pudo verificar el acceso. Inténtalo nuevamente.';
        mensaje.classList.remove('hidden');
        return;
    }

    let inscritoId = null;
    let accesoCapitan = null;
    if (verificacionCapitan.data) {
        const acceso = await db.rpc('jc_capitan_login', {
            p_ci: ciInput,
            p_password_hash: hashContrasenaGlobal
        });
        if (acceso.error || !acceso.data?.token) {
            if (acceso.error) console.error('Error validando el acceso de capitán:', acceso.error);
            mensaje.textContent = acceso.data?.error || acceso.error?.message || 'No se pudo iniciar sesión como capitán.';
            mensaje.classList.remove('hidden');
            return;
        }
        inscritoId = acceso.data.inscrito_id;
        accesoCapitan = acceso.data;
    }

    await cargarTiposInscripcionPublicos();
    const consulta = db.from('inscritos')
        .select('*, tipos_inscripcion(*)')
    const { data: inscrito, error } = inscritoId
        ? await consulta.eq('id', inscritoId).maybeSingle()
        : await consulta.eq('ci', ciInput).maybeSingle();
    if (error || !inscrito) {
        console.error('Error consultando el perfil del campamentista:', error);
        mensaje.textContent = 'No se encontró un registro activo para este usuario en la gestión actual.';
        mensaje.classList.remove('hidden');
        if (accesoCapitan?.token) await db.rpc('jc_capitan_cerrar_sesion', { p_token: accesoCapitan.token });
        return;
    }

    mensaje.classList.add('hidden');
    document.getElementById('btnTabCapitan').classList.toggle('hidden', !accesoCapitan);
    usuarioActual = inscrito;
    try {
        await cargarConfiguracionCamposInscripcionPortal();
    } catch (error) {
        console.error('Error cargando configuración de campos de inscripción del portal:', error);
        mensaje.textContent = `No se pudo cargar la configuración de inscripción: ${error.message}`;
        mensaje.classList.remove('hidden');
        return;
    }
    await cargarPerfil();
    await cargarCronogramaPublico();
    if (accesoCapitan) {
        await inicializarPortalCapitan(accesoCapitan, ciInput);
        cambiarPestanaPerfil('inicio');
    } else {
        cambiarPestanaPerfil('inicio');
    }
}

async function cargarPerfil() {
    document.getElementById('secBusqueda').classList.add('hidden');
    document.getElementById('secPerfil').classList.remove('hidden');
    const movil = window.matchMedia('(max-width: 767px)').matches;
    document.getElementById('btnTogglePortalSidebar').classList.remove('hidden');
    establecerPortalSidebarVisible(!movil);

    document.getElementById('btnNavAdmin').classList.add('hidden');
    document.getElementById('btnNavInicio').classList.remove('hidden');

    aplicarConfiguracionCamposPortal();
    document.getElementById('usrNombre').value = usuarioActual.nombre_completo || '';
    const fotoPerfil = document.getElementById('fotoPerfilCampamentista');
    fotoPerfil.src = urlArchivoSegura(usuarioActual.foto_perfil_url) || '';
    fotoPerfil.classList.toggle('hidden', !fotoPerfil.src);
    document.getElementById('usrTelefono').value = usuarioActual.telefono || '';
    document.getElementById('usrFechaNac').value = usuarioActual.fecha_nacimiento
        ? formatearFechaLatina(usuarioActual.fecha_nacimiento)
        : '';
    actualizarVistaFechaNacimiento();

    asignarCelula('usrCelula', 'usrCelulaOtra', usuarioActual.celula);
    document.getElementById('usrTalla').value = usuarioActual.talla_polera || '';

    const selectUser = document.getElementById('usrTipoInscripcion');
    if (usuarioActual.tipo_inscripcion_id) {
        let existeEnSelect = Array.from(selectUser.options).some(opt => opt.value === usuarioActual.tipo_inscripcion_id);
        if (!existeEnSelect && usuarioActual.tipos_inscripcion) {
            const t = usuarioActual.tipos_inscripcion;
            let label = t.es_manual ? `${t.nombre} (Asignado Admin)` : `${t.nombre} (Bs ${t.precio})`;
            selectUser.innerHTML += `<option value="${escaparHtml(t.id)}" selected>${escaparHtml(label)}</option>`;
        }
    }
    selectUser.value = usuarioActual.tipo_inscripcion_id || '';

    document.getElementById('usrActividad').value = usuarioActual.actividad_favorita || '';
    document.getElementById('usrHabilidad').value = usuarioActual.habilidad_especial || '';
    document.getElementById('usrSabeNadar').value = typeof usuarioActual.sabe_nadar === 'boolean'
        ? String(usuarioActual.sabe_nadar)
        : '';
    document.getElementById('usrEmergencia').value = usuarioActual.contacto_emergencia || '';
    document.getElementById('usrAlergias').value = usuarioActual.alergias_medicina || '';

    document.getElementById('lblEquipo').innerText = usuarioActual.equipo || 'Sin Asignar';
    await Promise.all([
        cargarLogoEquipoPortal(usuarioActual.equipo),
        cargarPlantillaCartaPortal()
    ]);

    const seccionMenor = document.getElementById('secMenorEdad');
    seccionMenor.classList.toggle('hidden', !usuarioActual.es_menor);
    if (usuarioActual.es_menor) {
        document.getElementById('usrTutorNombre').value = usuarioActual.tutor_nombre || '';
        document.getElementById('usrTutorTel').value = usuarioActual.tutor_telefono || '';
    } else {
        document.getElementById('usrTutorNombre').value = '';
        document.getElementById('usrTutorTel').value = '';
    }

    const contAlerta = document.getElementById('alertaCartaContenedor');
    const iconoAlerta = document.getElementById('iconoAlertaCarta');
    const tituloAlerta = document.getElementById('tituloAlertaCarta');
    const descAlerta = document.getElementById('descAlertaCarta');
    const txtEstado = document.getElementById('txtEstadoCarta');

    contAlerta.classList.remove('hidden', 'bg-yellow-50', 'border-yellow-500', 'bg-blue-50', 'border-blue-500', 'bg-green-50', 'border-green-500', 'bg-red-50', 'border-red-500');

    const estado = usuarioActual.estado_carta || (usuarioActual.carta_compromiso_url ? 'En Revisión' : 'Pendiente');

    if (estado === 'Aprobada') {
        const cartaUrl = urlArchivoSegura(usuarioActual.carta_compromiso_url);
        contAlerta.classList.add('bg-green-50', 'border-green-500');
        iconoAlerta.className = 'fa-solid fa-circle-check text-green-600 text-2xl';
        tituloAlerta.className = 'font-bold text-sm text-green-900';
        tituloAlerta.innerText = 'Carta de Compromiso Aprobada';
        descAlerta.className = 'text-xs text-green-700';
        descAlerta.innerText = 'Tu carta de compromiso ha sido verificada y aprobada.';
        txtEstado.innerHTML = `<span class="text-green-600 flex items-center gap-1"><i class="fa-solid fa-circle-check"></i> Carta Aprobada: ${cartaUrl ? `<a href="${escaparHtml(cartaUrl)}" target="_blank" rel="noopener noreferrer" class="underline text-blue-600 font-bold">Ver Documento</a>` : 'Documento no disponible'}</span>`;
        document.getElementById('btnSubirCarta').disabled = false;
    } else if (estado === 'En Revisión') {
        const cartaUrl = urlArchivoSegura(usuarioActual.carta_compromiso_url);
        contAlerta.classList.add('bg-blue-50', 'border-blue-500');
        iconoAlerta.className = 'fa-solid fa-clock-rotate-left text-blue-600 text-2xl';
        tituloAlerta.className = 'font-bold text-sm text-blue-900';
        tituloAlerta.innerText = 'Carta en Revisión';
        descAlerta.className = 'text-xs text-blue-700';
        descAlerta.innerText = 'Tu carta fue subida y está siendo revisada por un administrador.';
        txtEstado.innerHTML = `<span class="text-blue-600 flex items-center gap-1"><i class="fa-solid fa-spinner fa-spin"></i> Carta en Revisión: ${cartaUrl ? `<a href="${escaparHtml(cartaUrl)}" target="_blank" rel="noopener noreferrer" class="underline font-bold">Ver Documento Enviado</a>` : 'Documento no disponible'}</span>`;
        document.getElementById('btnSubirCarta').disabled = true;
        document.getElementById('btnSubirCarta').title = "Tienes una carta pendiente de revisión.";
    } else if (estado === 'Rechazada') {
        contAlerta.classList.add('bg-red-50', 'border-red-500');
        iconoAlerta.className = 'fa-solid fa-triangle-exclamation text-red-600 text-2xl';
        tituloAlerta.className = 'font-bold text-sm text-red-900';
        tituloAlerta.innerText = 'Carta Observada / Rechazada';
        descAlerta.className = 'text-xs text-red-700';
        descAlerta.innerText = 'Por favor vuelve a subir tu carta de compromiso con la firma legible.';
        txtEstado.innerHTML = `<span class="text-red-600 flex items-center gap-1"><i class="fa-solid fa-circle-xmark"></i> Documento Rechazado. Sube una nueva foto.</span>`;
        document.getElementById('btnSubirCarta').disabled = false;
    } else {
        contAlerta.classList.add('bg-yellow-50', 'border-yellow-500');
        iconoAlerta.className = 'fa-solid fa-file-contract text-yellow-600 text-2xl';
        tituloAlerta.className = 'font-bold text-sm text-yellow-900';
        tituloAlerta.innerText = 'Carta de Compromiso Requerida';
        descAlerta.className = 'text-xs text-yellow-700';
        descAlerta.innerText = 'Para completar tu inscripción debes adjuntar tu carta firmada.';
        txtEstado.innerHTML = `<span class="text-red-500 flex items-center gap-1"><i class="fa-solid fa-circle-xmark"></i> Carta no adjuntada.</span>`;
        document.getElementById('btnSubirCarta').disabled = false;
    }

    let pagos = [];
    let errorPagos = null;
    try {
        const resultadoPagos = await db.from('pagos').select('*').eq('inscrito_id', usuarioActual.id);
        pagos = resultadoPagos.data || [];
        errorPagos = resultadoPagos.error;
    } catch (error) {
        errorPagos = error;
    }
    if (errorPagos) {
        console.error('Error cargando los pagos del campamentista:', errorPagos);
    }
    let totalAprobado = 0;
    let tienePagoPendiente = false;

    const tbody = document.getElementById('tblHistorialPagos');
    if (errorPagos) {
        tbody.innerHTML = '<tr><td colspan="4" class="p-3 text-center text-red-700">No se pudo cargar el historial de pagos. Inténtalo nuevamente.</td></tr>';
    } else {
        tbody.innerHTML = '';
        pagos.forEach(p => {
            if (p.estado === 'Aprobado') totalAprobado += Number(p.monto);
            if (p.estado === 'Pendiente') tienePagoPendiente = true;

            let colorEstado = p.estado === 'Aprobado' ? 'bg-green-100 text-green-700' : (p.estado === 'Pendiente' ? 'bg-yellow-100 text-yellow-700' : 'bg-red-100 text-red-700');
            const comprobanteUrl = urlArchivoSegura(p.comprobante_url);
            tbody.innerHTML += `
  <tr>
    <td class="p-2">${escaparHtml(formatearFechaHora24(p.created_at || p.fecha))}</td>
    <td class="p-2 font-bold">Bs ${escaparHtml(p.monto)}</td>
    <td class="p-2">${comprobanteUrl ? `<a href="${escaparHtml(comprobanteUrl)}" target="_blank" rel="noopener noreferrer" class="text-blue-600 underline font-bold">Ver Foto</a>` : 'Sin archivo'}</td>
    <td class="p-2"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${colorEstado}">${escaparHtml(p.estado)}</span></td>
  </tr>`;
        });
    }

    const btnEnviarComprobante = document.getElementById('btnEnviarComprobante');
    const msgPagoBloqueado = document.getElementById('msgPagoBloqueado');

    if (errorPagos) {
        btnEnviarComprobante.disabled = true;
        btnEnviarComprobante.classList.add('opacity-50', 'cursor-not-allowed');
        msgPagoBloqueado.textContent = 'No se pudo verificar el estado de tus pagos. Inténtalo nuevamente antes de enviar otro comprobante.';
        msgPagoBloqueado.classList.remove('hidden');
    } else if (tienePagoPendiente) {
        btnEnviarComprobante.disabled = true;
        btnEnviarComprobante.classList.add('opacity-50', 'cursor-not-allowed');
        msgPagoBloqueado.textContent = 'Tienes un abono pendiente de revisión por el tesorero. Podrás subir otro pago cuando este sea procesado.';
        msgPagoBloqueado.classList.remove('hidden');
    } else {
        btnEnviarComprobante.disabled = false;
        btnEnviarComprobante.classList.remove('opacity-50', 'cursor-not-allowed');
        msgPagoBloqueado.classList.add('hidden');
    }

    let costoTotal = 140;
    if (usuarioActual.tipos_inscripcion) {
        if (usuarioActual.tipos_inscripcion.es_manual) {
            costoTotal = usuarioActual.precio_personalizado || 0;
        } else {
            costoTotal = usuarioActual.tipos_inscripcion.precio || 0;
        }
    }
    costoTotal = Number(costoTotal) || 0;

    document.getElementById('lblCosto').innerText = `Bs ${costoTotal}`;
    document.getElementById('lblAbonado').innerText = errorPagos ? 'No disponible' : `Bs ${totalAprobado}`;
    document.getElementById('lblSaldo').innerText = errorPagos ? 'No disponible' : `Bs ${Math.max(0, costoTotal - totalAprobado)}`;

    const estilosAdvertencia = {
        alerta: {
            borde: 'border-amber-200', fondo: 'bg-amber-50', icono: 'fa-solid fa-triangle-exclamation text-amber-700',
            tituloClase: 'text-amber-900', textoClase: 'text-amber-900',
            botonClase: 'border-amber-300 bg-white text-amber-900 hover:bg-amber-100'
        },
        error: {
            borde: 'border-red-200', fondo: 'bg-red-50', icono: 'fa-solid fa-circle-exclamation text-red-700',
            tituloClase: 'text-red-900', textoClase: 'text-red-900',
            botonClase: 'border-red-300 bg-white text-red-900 hover:bg-red-100'
        },
        info: {
            borde: 'border-blue-200', fondo: 'bg-blue-50', icono: 'fa-solid fa-clock text-blue-700',
            tituloClase: 'text-blue-900', textoClase: 'text-blue-900',
            botonClase: 'border-blue-300 bg-white text-blue-900 hover:bg-blue-100'
        }
    };
    const advertencias = [];
    const agregarAdvertencia = (titulo, detalle, tab, accion, estilo = 'alerta') => {
        advertencias.push({ titulo, detalle, tab, accion, ...estilosAdvertencia[estilo] });
    };

    if (estado === 'En Revisión') {
        agregarAdvertencia('Carta en revisión', 'La administración todavía debe revisar tu carta de compromiso.', 'carta', 'Ver carta', 'info');
    } else if (estado === 'Rechazada') {
        agregarAdvertencia('Carta observada o rechazada', 'Sube una nueva copia firmada y legible para que vuelva a ser revisada.', 'carta', 'Actualizar carta', 'error');
    } else if (estado === 'Aprobada' && !usuarioActual.carta_compromiso_url) {
        agregarAdvertencia('Documento de carta no disponible', 'La carta figura como aprobada, pero no se encontró el archivo adjunto. Contacta a administración si no puedes resolverlo.', 'carta', 'Revisar carta', 'error');
    } else if (estado !== 'Aprobada') {
        agregarAdvertencia('Falta tu carta de compromiso', 'Adjunta tu carta firmada para completar la inscripción.', 'carta', 'Subir carta');
    }

    if (errorPagos) {
        agregarAdvertencia('No se pudo verificar tus comprobantes', 'El historial no está disponible en este momento. Inténtalo nuevamente más tarde.', 'historial', 'Ver historial', 'error');
    } else {
        const pagosPendientes = pagos.filter(pago => pago.estado === 'Pendiente');
        const pagosObservados = pagos.filter(pago => !['Aprobado', 'Pendiente'].includes(pago.estado));
        if (pagosPendientes.length) {
            agregarAdvertencia(
                pagosPendientes.length === 1 ? 'Comprobante en revisión' : 'Comprobantes en revisión',
                `${pagosPendientes.length} ${pagosPendientes.length === 1 ? 'comprobante está pendiente' : 'comprobantes están pendientes'} de revisión por tesorería.`,
                'historial',
                'Ver historial',
                'info'
            );
        }
        if (pagosObservados.length && Math.max(0, costoTotal - totalAprobado) > 0) {
            agregarAdvertencia(
                pagosObservados.length === 1 ? 'Comprobante observado' : 'Comprobantes observados',
                `${pagosObservados.length} ${pagosObservados.length === 1 ? 'pago fue observado o rechazado' : 'pagos fueron observados o rechazados'}. Revisa el motivo en tu historial y vuelve a enviar el comprobante si corresponde.`,
                'historial',
                'Revisar pagos',
                'error'
            );
        }
        if (!pagos.length && costoTotal > 0) {
            agregarAdvertencia('Aún no registras comprobantes', 'Si ya realizaste un pago, envía el comprobante para que tesorería pueda revisarlo.', 'pago', 'Subir comprobante');
        }
    }

    const datosFaltantes = CAMPOS_CONFIGURABLES_INSCRIPCION
        .filter(campo => {
            const config = obtenerConfiguracionCampoInscripcion(
                configuracionCamposInscripcionPortal,
                campo.key,
                'portal'
            );
            if (!config.visible || !config.required) return false;
            if (['tutor_nombre', 'tutor_telefono'].includes(campo.key) && !usuarioActual.es_menor) return false;
            const valor = campo.key === 'foto_perfil_url'
                ? usuarioActual.foto_perfil_url
                : usuarioActual[campo.key];
            if (campo.key === 'sabe_nadar') return typeof valor !== 'boolean';
            return !String(valor || '').trim();
        })
        .map(campo => campo.label.toLocaleLowerCase('es'));
    if (datosFaltantes.length) {
        agregarAdvertencia(
            'Faltan datos personales obligatorios',
            `Completa: ${datosFaltantes.join(', ')}.`,
            'datos',
            'Completar mis datos'
        );
    }

    renderizarAdvertenciasResumen(advertencias);
    actualizarBannerSaldoPortal(costoTotal, totalAprobado, errorPagos);

    // CONTROL DE BLOQUEO DE EDICIÓN DE DATOS
    let edicion = null;
    let errorEdicion = null;
    try {
        const resultadoEdicion = await db.from('solicitudes_edicion')
            .select('*')
            .eq('inscrito_id', usuarioActual.id)
            .eq('estado', 'Pendiente')
            .maybeSingle();
        edicion = resultadoEdicion.data;
        errorEdicion = resultadoEdicion.error;
    } catch (error) {
        errorEdicion = error;
    }
    const btnEdit = document.getElementById('btnHabilitarEdicion');
    const badgeEdic = document.getElementById('badgeEdicion');
    const panelCambio = document.getElementById('panelCambioPendiente');
    const tituloCambio = panelCambio.querySelector('h4');
    const descripcionCambio = panelCambio.querySelector('p');

    if (errorEdicion) {
        console.error('Error verificando solicitudes de edición pendientes:', errorEdicion);
        badgeEdic.textContent = 'No se pudo verificar el estado de edición';
        badgeEdic.classList.remove('hidden');
        btnEdit.disabled = true;
        btnEdit.classList.add('opacity-50', 'cursor-not-allowed');
        tituloCambio.textContent = 'No se pudo verificar el estado de edición';
        descripcionCambio.textContent = 'Inténtalo nuevamente antes de enviar otra solicitud de actualización.';
        document.getElementById('listaCambiosPendientes').textContent = '';
        panelCambio.classList.remove('hidden');
        deshabilitarFormularioPerfil();
    } else if (edicion) {
        badgeEdic.textContent = '🔒 Edición Bloqueada (Cambio en Revisión)';
        badgeEdic.classList.remove('hidden');
        btnEdit.disabled = true;
        btnEdit.classList.add('opacity-50', 'cursor-not-allowed');
        btnEdit.title = 'Ya tienes una solicitud de modificación en revisión por los administradores.';
        tituloCambio.textContent = 'Modificación en revisión';
        descripcionCambio.textContent = 'No puedes enviar otra solicitud hasta que esta sea aprobada o rechazada. Así quedarían los datos si se aprueba:';
        mostrarCambiosPendientes(edicion);
        deshabilitarFormularioPerfil();
    } else {
        badgeEdic.textContent = '🔒 Edición Bloqueada (Cambio en Revisión)';
        badgeEdic.classList.add('hidden');
        btnEdit.disabled = false;
        btnEdit.classList.remove('opacity-50', 'cursor-not-allowed');
        btnEdit.removeAttribute('title');
        tituloCambio.textContent = 'Modificación en revisión';
        descripcionCambio.textContent = 'No puedes enviar otra solicitud hasta que esta sea aprobada o rechazada. Así quedarían los datos si se aprueba:';
        panelCambio.classList.add('hidden');
    }
}

async function cargarPlantillaCartaPortal() {
    const estado = document.getElementById('estadoPlantillaCartaPortal');
    const enlace = document.getElementById('btnDescargarPlantillaCartaPortal');
    if (!estado || !enlace) return;
    enlace.classList.add('hidden');
    enlace.removeAttribute('href');
    let resultado;
    try {
        resultado = await db.rpc('jc_cartas_plantillas_publicas');
    } catch (error) {
        console.error('Error consultando plantillas de cartas:', error);
        estado.textContent = 'No se pudo consultar la plantilla. Inténtalo nuevamente más tarde.';
        return;
    }
    const { data, error } = resultado;
    if (error) {
        console.error('Error consultando plantillas de cartas:', error);
        estado.textContent = 'No se pudo consultar la plantilla. Inténtalo nuevamente más tarde.';
        return;
    }

    const categoria = usuarioActual?.es_menor ? 'menores' : 'mayores';
    const plantilla = data?.[categoria];
    const url = plantilla?.habilitada ? urlArchivoSegura(plantilla.url) : '';
    if (!url) {
        estado.textContent = 'La plantilla correspondiente a tu edad todavía no está disponible para descarga.';
        return;
    }

    enlace.href = url;
    enlace.download = `carta-compromiso-${categoria}.pdf`;
    enlace.classList.remove('hidden');
    estado.textContent = 'Descarga la plantilla, fírmala y súbela para que administración pueda revisarla.';
}

async function cargarLogoEquipoPortal(equipo) {
    const imagen = document.getElementById('logoEquipoPortalCampamentista');
    const icono = document.getElementById('iconoEquipoPortal');
    if (!imagen || !icono) return;
    imagen.classList.add('hidden');
    imagen.removeAttribute('src');
    icono.classList.remove('hidden');
    if (!equipo || equipo === 'Sin Asignar') return;

    let resultado;
    try {
        resultado = await db.rpc('jc_equipos_logos_publicos');
    } catch (error) {
        console.error('Error consultando logo del equipo:', error);
        return;
    }
    const { data, error } = resultado;
    if (error) {
        console.error('Error consultando logo del equipo:', error);
        return;
    }
    const nombreEquipo = String(equipo).trim().toLocaleLowerCase('es');
    const registro = (Array.isArray(data) ? data : []).find(item =>
        String(item.equipo || '').trim().toLocaleLowerCase('es') === nombreEquipo);
    const url = urlArchivoSegura(registro?.logo_url);
    if (!url) return;

    imagen.src = url;
    imagen.classList.remove('hidden');
    icono.classList.add('hidden');
}

function mostrarCambiosPendientes(edicion) {
    const panel = document.getElementById('panelCambioPendiente');
    const lista = document.getElementById('listaCambiosPendientes');
    const campos = [
        ['nombre_completo', 'Nombre completo'], ['telefono', 'Teléfono'],
        ['fecha_nacimiento', 'Fecha de nacimiento'], ['celula', 'Célula'],
        ['talla_polera', 'Talla de polera'], ['tipo_inscripcion_id', 'Tipo de inscripción'],
        ['actividad_favorita', 'Actividad favorita'], ['habilidad_especial', 'Habilidad o talento'],
        ['sabe_nadar', '¿Sabe nadar?'],
        ['contacto_emergencia', 'Contacto de emergencia'], ['alergias_medicina', 'Alergias o medicamentos'],
        ['tutor_nombre', 'Nombre del tutor'], ['tutor_telefono', 'Teléfono del tutor']
    ];
    const selectorTipo = document.getElementById('usrTipoInscripcion');
    lista.replaceChildren();

    campos.forEach(([campo, etiqueta]) => {
        const actual = usuarioActual[campo] ?? '';
        const propuesto = edicion[campo] ?? '';
        if (String(actual) === String(propuesto)) return;

        const mostrarValor = (valor) => {
            if (campo === 'sabe_nadar') return valor === true ? 'Sí' : valor === false ? 'No' : 'Sin registrar';
            if (!valor) return 'Sin registrar';
            if (campo === 'fecha_nacimiento') return formatearFechaLatina(valor);
            if (campo === 'tipo_inscripcion_id') {
                const opcion = Array.from(selectorTipo.options).find(item => item.value === valor);
                return opcion?.textContent || valor;
            }
            return valor;
        };

        const fila = document.createElement('div');
        fila.className = 'rounded-lg border border-yellow-200 bg-white p-3';
        const titulo = document.createElement('p');
        titulo.className = 'text-xs font-bold text-gray-700 mb-2';
        titulo.textContent = etiqueta;
        const valores = document.createElement('div');
        valores.className = 'grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs';

        const valorActual = document.createElement('p');
        valorActual.className = 'text-gray-500';
        valorActual.textContent = `Actual: ${mostrarValor(actual)}`;
        const valorPropuesto = document.createElement('p');
        valorPropuesto.className = 'font-bold text-yellow-800 bg-yellow-100 rounded px-2 py-1';
        valorPropuesto.textContent = `Si se aprueba: ${mostrarValor(propuesto)}`;

        valores.append(valorActual, valorPropuesto);
        fila.append(titulo, valores);
        lista.append(fila);
    });

    if (!lista.childElementCount) {
        const mensaje = document.createElement('p');
        mensaje.className = 'text-xs text-yellow-800';
        mensaje.textContent = 'La solicitud no contiene cambios visibles en estos datos.';
        lista.append(mensaje);
    }
    panel.classList.remove('hidden');
}

function deshabilitarFormularioPerfil() {
    document.querySelectorAll('.usr-input').forEach(i => {
        i.disabled = true;
        i.classList.add('bg-gray-50');
        i.classList.remove('bg-white', 'border-yellow-400');
    });
    document.getElementById('secBotonGuardar').classList.add('hidden');
}

function habilitarEdicion() {
    document.querySelectorAll('.usr-input').forEach(i => {
        i.disabled = false;
        i.classList.remove('bg-gray-50');
        i.classList.add('bg-white', 'border-yellow-400');
    });
    document.getElementById('secBotonGuardar').classList.remove('hidden');
}

async function solicitarCambioDatos() {
    const tipoInscripcionVal = document.getElementById('usrTipoInscripcion').value;
    const tipoConfig = obtenerConfiguracionCampoInscripcion(
        configuracionCamposInscripcionPortal,
        'tipo_inscripcion_id',
        'portal'
    );
    if (tipoConfig.visible && !await validarCupoCamaPortal()) return;
    const fechaNacEntrada = document.getElementById('usrFechaNac').value.trim();
    const fechaNacimientoISO = convertirFechaNacimientoISO(fechaNacEntrada);
    if (fechaNacEntrada && !fechaNacimientoISO) {
        alert('Ingresa una fecha válida con formato dd/mm/yyyy.');
        return;
    }
    const celula = obtenerCelula('usrCelula', 'usrCelulaOtra');
    const esMenorVal = fechaNacimientoISO
        ? calcularEdad(fechaNacimientoISO) < 18
        : !!usuarioActual.es_menor;
    for (const campo of CAMPOS_CONFIGURABLES_INSCRIPCION) {
        const configuracion = obtenerConfiguracionCampoInscripcion(
            configuracionCamposInscripcionPortal,
            campo.key,
            'portal'
        );
        if (!configuracion.visible || !configuracion.required || campo.key === 'foto_perfil_url') continue;
        if (['tutor_nombre', 'tutor_telefono'].includes(campo.key) && !esMenorVal) continue;
        const valor = campo.key === 'fecha_nacimiento'
            ? fechaNacimientoISO
            : campo.key === 'celula'
                ? celula
                : campo.key === 'sabe_nadar'
                    ? document.getElementById('usrSabeNadar').value
                    : document.getElementById(CAMPOS_CONFIGURABLES_INSCRIPCION.find(item => item.key === campo.key).portal.input).value.trim();
        const estaCompleto = campo.key === 'sabe_nadar'
            ? valor === 'true' || valor === 'false'
            : !!valor;
        if (!estaCompleto) {
            alert(`Completa el campo obligatorio: ${campo.label}.`);
            document.getElementById(campo.portal.input)?.focus();
            return;
        }
    }
    if (
        obtenerConfiguracionCampoInscripcion(configuracionCamposInscripcionPortal, 'celula', 'portal').visible &&
        obtenerConfiguracionCampoInscripcion(configuracionCamposInscripcionPortal, 'celula', 'portal').required &&
        document.getElementById('usrCelula').value === 'Otra' &&
        !celula
    ) {
        alert('Escribe el nombre de la célula seleccionada como "Otra".');
        return;
    }
    const sabeNadarVal = document.getElementById('usrSabeNadar').value;

    const datos = {
        inscrito_id: usuarioActual.id,
        nombre_completo: document.getElementById('usrNombre').value.trim() || null,
        telefono: document.getElementById('usrTelefono').value.trim() || null,
        fecha_nacimiento: fechaNacimientoISO,
        celula: celula || null,
        talla_polera: document.getElementById('usrTalla').value || null,
        tipo_inscripcion_id: tipoInscripcionVal ? tipoInscripcionVal : null,
        actividad_favorita: document.getElementById('usrActividad').value || null,
        habilidad_especial: document.getElementById('usrHabilidad').value.trim() || null,
        sabe_nadar: sabeNadarVal === 'true',
        contacto_emergencia: document.getElementById('usrEmergencia').value.trim() || null,
        alergias_medicina: document.getElementById('usrAlergias').value.trim() || null,
        tutor_nombre: document.getElementById('usrTutorNombre').value.trim() || null,
        tutor_telefono: document.getElementById('usrTutorTel').value.trim() || null
    };

    if (!sabeNadarVal) delete datos.sabe_nadar;
    for (const campo of CAMPOS_CONFIGURABLES_INSCRIPCION) {
        if (!obtenerConfiguracionCampoInscripcion(
            configuracionCamposInscripcionPortal,
            campo.key,
            'portal'
        ).visible) {
            delete datos[campo.key];
        }
    }

    const camposEditables = Object.keys(datos).filter(campo => campo !== 'inscrito_id');
    const hayCambios = camposEditables.some(campo => {
        const valorActual = usuarioActual[campo] ?? '';
        const valorPropuesto = datos[campo] ?? '';
        if (campo === 'fecha_nacimiento') {
            return String(valorActual).split('T')[0] !== String(valorPropuesto).split('T')[0];
        }
        return String(valorActual).trim() !== String(valorPropuesto).trim();
    });

    if (!hayCambios) {
        alert('No se detectaron cambios en tus datos. No se envió ninguna solicitud.');
        return;
    }

    const { data, error } = await db.from('solicitudes_edicion').insert([datos]);

    if (error) {
        alert('Error al enviar la solicitud: ' + error.message);
        return;
    }

    alert('Tu solicitud de actualización ha sido enviada con éxito para revisión del Administrador.');
    cargarPerfil();
}

async function subirCartaCompromiso() {
    const fileInput = document.getElementById('cartaArchivo');
    if (fileInput.files.length === 0) return alert('Por favor selecciona la foto o PDF de tu carta.');

    const archivoOriginal = fileInput.files[0];
    if (!validarArchivo(archivoOriginal)) return;
    let file = await optimizarYComprimirImagen(archivoOriginal);
    const fileName = `carta_${nombreArchivoAleatorio(file)}`;

    let resultadoSubida;
    try {
        resultadoSubida = await db.storage.from('cartas').upload(fileName, file);
    } catch (error) {
        console.error('Error subiendo carta de compromiso:', error);
        return alert(`No se pudo subir la carta: ${error.message}`);
    }
    const { error: uploadErr } = resultadoSubida;
    if (uploadErr) return alert('Error al subir carta: ' + uploadErr.message);

    const { data: urlData } = db.storage.from('cartas').getPublicUrl(fileName);

    let resultadoActualizacion;
    try {
        resultadoActualizacion = await db.from('inscritos').update({
            carta_compromiso_url: urlData.publicUrl,
            estado_carta: 'En Revisión'
        }).eq('id', usuarioActual.id).select('id').maybeSingle();
    } catch (error) {
        console.error('Error guardando la carta de compromiso:', error);
        return alert(`La carta se subió, pero no se pudo guardar en el perfil: ${error.message}`);
    }
    if (resultadoActualizacion.error || !resultadoActualizacion.data) {
        const error = resultadoActualizacion.error;
        console.error('Error guardando la carta de compromiso:', error || 'No se encontró el perfil actualizado.');
        return alert(`La carta se subió, pero no se pudo guardar en el perfil: ${error?.message || 'No se encontró el registro actualizado.'}`);
    }

    usuarioActual.carta_compromiso_url = urlData.publicUrl;
    usuarioActual.estado_carta = 'En Revisión';

    alert('Carta de compromiso subida. Ha quedado en revisión.');
    await cargarPerfil();
}

async function subirComprobante() {
    const monto = document.getElementById('pagoMonto').value;
    const fileInput = document.getElementById('pagoArchivo');

    if (!monto || fileInput.files.length === 0) {
        return alert('⚠️ Por favor ingresa el monto y adjunta OBLIGATORIAMENTE la foto o recibo del comprobante.');
    }

    const archivoOriginal = fileInput.files[0];
    if (!validarArchivo(archivoOriginal)) return;
    let file = await optimizarYComprimirImagen(archivoOriginal);
    const fileName = `pago_${nombreArchivoAleatorio(file)}`;

    let resultadoSubida;
    try {
        resultadoSubida = await db.storage.from('comprobantes').upload(fileName, file);
    } catch (error) {
        console.error('Error subiendo comprobante de pago:', error);
        return alert(`No se pudo subir el comprobante: ${error.message}`);
    }
    const { error: uploadErr } = resultadoSubida;
    if (uploadErr) return alert('Error al subir comprobante: ' + uploadErr.message);

    const { data: urlData } = db.storage.from('comprobantes').getPublicUrl(fileName);

    let resultadoPago;
    try {
        resultadoPago = await db.from('pagos').insert([{
            inscrito_id: usuarioActual.id,
            monto: monto,
            comprobante_url: urlData.publicUrl,
            observaciones: document.getElementById('pagoObs').value
        }]).select('id').single();
    } catch (error) {
        console.error('Error registrando comprobante de pago:', error);
        return alert(`El archivo se subió, pero no se pudo registrar el pago: ${error.message}`);
    }
    if (resultadoPago.error || !resultadoPago.data) {
        const error = resultadoPago.error;
        console.error('Error registrando comprobante de pago:', error || 'No se recibió el pago creado.');
        return alert(`El archivo se subió, pero no se pudo registrar el pago: ${error?.message || 'No se recibió confirmación del registro.'}`);
    }

    alert('Comprobante enviado exitosamente a Tesorería para verificación.');
    await cargarPerfil();
}

async function abrirModalAyuda() {
    const cont = document.getElementById('listaAdminsAyuda');
    cont.innerHTML = '<p class="text-xs text-gray-500">Cargando encargados…</p>';
    document.getElementById('modalAyudaConsultas').classList.remove('hidden');
    const { data: admins, error } = await db.from('administradores')
        .select('nombre, telefono, foto_perfil_url');
    if (error) {
        console.error('Error cargando encargados de atención:', error);
        cont.innerHTML = '<p class="text-xs text-red-600" role="alert">No se pudieron cargar los encargados. Inténtalo nuevamente.</p>';
        return;
    }
    if (!admins?.length) {
        cont.innerHTML = '<p class="text-xs text-gray-500">No hay encargados disponibles.</p>';
        return;
    }

    cont.innerHTML = '';

    admins.forEach(a => {
        let telClean = (a.telefono || '').replace(/\D/g, '');
        let btnWp = telClean
            ? `<a href="https://wa.me/${telClean}" target="_blank" rel="noopener noreferrer" class="inline-flex shrink-0 items-center justify-center gap-1.5 bg-green-600 hover:bg-green-700 focus:outline-none focus:ring-2 focus:ring-green-500 focus:ring-offset-2 text-white font-bold text-xs px-3 py-2 rounded-lg shadow-sm transition whitespace-nowrap">
                                         <i class="fa-brands fa-whatsapp text-base"></i> WhatsApp
               </a>`
            : `<span class="text-[10px] text-gray-400 font-semibold italic">Sin número</span>`;

        const foto = urlArchivoSegura(a.foto_perfil_url);
        cont.innerHTML += `
            <div class="p-3 bg-indigo-50/60 rounded-xl border border-indigo-100 flex items-center justify-between gap-3">
                <div class="flex min-w-0 items-center gap-3">
                    ${foto
                        ? `<button type="button" data-foto-encargado="${escaparHtml(foto)}" data-nombre-encargado="${escaparHtml(a.nombre)}" aria-label="Ampliar foto de ${escaparHtml(a.nombre)}" class="shrink-0 rounded-full focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:ring-offset-2"><img src="${escaparHtml(foto)}" alt="" loading="lazy" class="h-11 w-11 rounded-full border border-white object-cover shadow-sm"></button>`
                        : '<span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-indigo-500"><i class="fa-solid fa-user" aria-hidden="true"></i></span>'}
                <div class="min-w-0">
                    <h5 class="font-bold text-sm leading-snug text-indigo-950 break-words">${escaparHtml(a.nombre)}</h5>
                    <span class="text-[9px] text-indigo-600 font-semibold uppercase">STAFF</span>
                </div>
                </div>
                ${btnWp}
            </div>
        `;
    });
}

function ampliarFotoEncargado(foto, nombre) {
    const url = urlArchivoSegura(foto);
    if (!url) return;
    const imagen = document.getElementById('imagenFotoEncargadoAmpliada');
    imagen.src = url;
    imagen.alt = `Foto ampliada de ${nombre}`;
    document.getElementById('modalFotoEncargado').showModal();
}

function cerrarFotoEncargado() {
    document.getElementById('modalFotoEncargado').close();
}

document.getElementById('listaAdminsAyuda').addEventListener('click', event => {
    const boton = event.target.closest('[data-foto-encargado]');
    if (boton) ampliarFotoEncargado(boton.dataset.fotoEncargado, boton.dataset.nombreEncargado);
});

document.getElementById('modalFotoEncargado').addEventListener('close', () => {
    document.getElementById('imagenFotoEncargadoAmpliada').src = '';
});

document.getElementById('modalFotoEncargado').addEventListener('cancel', event => {
    event.preventDefault();
    cerrarFotoEncargado();
});

document.addEventListener('keydown', event => {
    const dialogo = document.getElementById('modalFotoEncargado');
    if (event.key === 'Escape' && dialogo.open) {
        event.preventDefault();
        cerrarFotoEncargado();
    }
}, true);

document.getElementById('modalFotoEncargado').addEventListener('click', event => {
    if (event.target === event.currentTarget) cerrarFotoEncargado();
});

function cerrarModalAyuda() {
    document.getElementById('modalAyudaConsultas').classList.add('hidden');
}

async function cargarSugerenciasCampamentista() {
    const resumen = document.getElementById('resumenSugerenciasCampamentista');
    const lista = document.getElementById('listaSugerenciasCampamentista');
    const boton = document.getElementById('btnEnviarSugerenciaCampamentista');
    if (!usuarioActual?.ci) {
        resumen.textContent = 'Inicia sesión en tu perfil para consultar o enviar observaciones.';
        boton.disabled = true;
        return;
    }

    resumen.textContent = 'Cargando tus observaciones...';
    const { data, error } = await db.rpc('jc_sugerencia_estado', { p_ci: usuarioActual.ci });
    if (error) {
        console.error('Error cargando observaciones del campamentista:', error);
        resumen.textContent = 'No se pudieron cargar tus observaciones. Intenta actualizar el módulo.';
        lista.replaceChildren();
        boton.disabled = true;
        return;
    }

    const reportes = Array.isArray(data?.reportes) ? data.reportes : [];
    const maximo = Math.max(1, Number(data?.max_pendientes) || 3);
    resumen.textContent = `Tienes ${reportes.length} de ${maximo} observación(es) pendiente(s).`;
    lista.innerHTML = reportes.map(reporte => `
        <details class="rounded-2xl border ${reporte.estado === 'en_revision' ? 'border-blue-200 bg-blue-50' : 'border-amber-200 bg-white'} p-4 shadow-sm">
            <summary class="cursor-pointer">
                <span class="rounded-full bg-white px-2.5 py-1 text-[10px] font-bold uppercase text-gray-700">${escaparHtml(reporte.estado === 'en_revision' ? 'En revisión' : 'Pendiente')}</span>
                <span class="ml-2 text-[10px] font-semibold text-gray-500">${escaparHtml(reporte.categoria)}</span>
                <span class="mt-2 block text-sm font-bold text-gray-900">${escaparHtml(reporte.titulo)}</span>
                <span class="mt-1 block text-[10px] font-semibold text-indigo-700">Ver observación y adjuntos</span>
            </summary>
            <div class="mt-3 border-t border-gray-200 pt-3">
                <p class="whitespace-pre-wrap text-xs text-gray-700">${escaparHtml(reporte.descripcion)}</p>
                ${renderizarImagenesSugerencia(reporte.adjuntos)}
                ${reporte.respuesta ? `<p class="mt-3 rounded-lg bg-white/80 p-3 text-xs text-gray-700"><strong>Respuesta:</strong> ${escaparHtml(reporte.respuesta)}</p>` : ''}
            </div>
        </details>`).join('');
    boton.disabled = reportes.length >= maximo;
    document.getElementById('btnAbrirFormularioSugerenciaCampamentista').classList.toggle('hidden', reportes.length >= maximo);
    document.getElementById('formSugerenciaCampamentista').classList.add('hidden');
    if (reportes.length >= maximo) {
        resumen.textContent += ' Alcanzaste el límite; espera a que se resuelva alguna.';
    }
}

async function enviarSugerenciaCampamentista(event) {
    event.preventDefault();
    if (!usuarioActual?.ci) return alert('Inicia sesión en tu perfil antes de enviar una observación.');
    const categoria = document.getElementById('campSugerenciaCategoria').value;
    const titulo = document.getElementById('campSugerenciaTitulo').value.trim();
    const descripcion = document.getElementById('campSugerenciaDescripcion').value.trim();
    const estado = document.getElementById('estadoEnvioSugerenciaCampamentista');
    const archivos = Array.from(document.getElementById('campSugerenciaImagenes').files || []);
    if (!titulo || !descripcion) return alert('Completa el resumen y los detalles.');
    const errorArchivos = validarImagenesSugerencia(archivos);
    if (errorArchivos) {
        estado.className = 'text-xs text-red-700';
        estado.textContent = errorArchivos;
        return;
    }

    const boton = document.getElementById('btnEnviarSugerenciaCampamentista');
    boton.disabled = true;
    let resultado;
    try {
        resultado = await db.rpc('jc_sugerencia_crear', {
            p_ci: usuarioActual.ci,
            p_categoria: categoria,
            p_titulo: titulo,
            p_descripcion: descripcion
        });
    } catch (error) {
        console.error('Error enviando sugerencia:', error);
        estado.className = 'text-xs text-red-700';
        estado.textContent = `No se pudo enviar la observación: ${error.message}`;
        boton.disabled = false;
        return;
    }
    if (resultado.error || !resultado.data) {
        const error = resultado.error;
        console.error('Error enviando sugerencia:', error);
        estado.className = 'text-xs text-red-700';
        estado.textContent = error?.message || 'No se recibió confirmación del reporte.';
        boton.disabled = false;
        return;
    }

    let mensajeAdjuntos = '';
    if (archivos.length) {
        const subida = await subirImagenesSugerencia(resultado.data, archivos);
        if (subida.rutas.length) {
            try {
                const adjuntos = await db.rpc('jc_sugerencia_adjuntar_campamentista', {
                    p_ci: usuarioActual.ci,
                    p_sugerencia_id: resultado.data,
                    p_rutas: subida.rutas
                });
                if (adjuntos.error) {
                    console.error('No se pudieron asociar las imágenes al reporte:', adjuntos.error);
                    mensajeAdjuntos = ` El reporte quedó guardado, pero no se asociaron las imágenes: ${adjuntos.error.message}`;
                }
            } catch (error) {
                console.error('No se pudieron asociar las imágenes al reporte:', error);
                mensajeAdjuntos = ` El reporte quedó guardado, pero no se asociaron las imágenes: ${error.message}`;
            }
        }
        if (subida.error) mensajeAdjuntos += ` ${subida.error}`;
    }
    document.getElementById('formSugerenciaCampamentista').reset();
    estado.className = 'text-xs text-green-700';
    estado.textContent = `Observación enviada a administración.${mensajeAdjuntos}`;
    await cargarSugerenciasCampamentista();
}

function toggleFormularioSugerenciaCampamentista() {
    document.getElementById('formSugerenciaCampamentista').classList.toggle('hidden');
}

function validarImagenesSugerencia(archivos) {
    if (archivos.length > 3) return 'Puedes adjuntar hasta 3 imágenes por reporte.';
    const permitidos = new Set(['image/jpeg', 'image/png', 'image/webp']);
    if (archivos.some(archivo => !permitidos.has(archivo.type))) return 'Adjunta imágenes JPG, PNG o WebP.';
    if (archivos.some(archivo => archivo.size > 3 * 1024 * 1024)) return 'Cada imagen debe pesar 3 MB o menos.';
    return '';
}

async function subirImagenesSugerencia(reporteId, archivos) {
    const extensiones = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
    const rutas = [];
    for (const archivo of archivos) {
        const ruta = `${reporteId}/${crypto.randomUUID()}.${extensiones[archivo.type]}`;
        try {
            const { error } = await db.storage.from('jc-sugerencias-adjuntos')
                .upload(ruta, archivo, { contentType: archivo.type, upsert: false });
            if (error) {
                console.error('Error subiendo imagen del reporte:', error);
                return { rutas, error: `No se pudieron subir todas las imágenes: ${error.message}` };
            }
            rutas.push(ruta);
        } catch (error) {
            console.error('Error subiendo imagen del reporte:', error);
            return { rutas, error: `No se pudieron subir todas las imágenes: ${error.message}` };
        }
    }
    return { rutas, error: '' };
}

function renderizarImagenesSugerencia(rutas) {
    const imagenes = Array.isArray(rutas) ? rutas : [];
    if (!imagenes.length) return '';
    return `<div class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">${imagenes.map((ruta, indice) => {
        const { data } = db.storage.from('jc-sugerencias-adjuntos').getPublicUrl(ruta);
        const url = urlArchivoSegura(data?.publicUrl);
        return url
            ? `<a href="${escaparHtml(url)}" target="_blank" rel="noopener noreferrer" aria-label="Abrir imagen adjunta ${indice + 1}"><img src="${escaparHtml(url)}" alt="Imagen adjunta ${indice + 1}" loading="lazy" class="h-28 w-full rounded-lg border border-gray-200 object-cover"></a>`
            : '';
    }).join('')}</div>`;
}

async function verQrPagoModal() {
    document.getElementById('modalVerQr').classList.remove('hidden');
    const { data } = await db.from('configuracion_sistema').select('valor').eq('clave', 'qr_pago_url').maybeSingle();
    const cont = document.getElementById('contImagenQr');
    const btnDesc = document.getElementById('btnDescargarQr');

    if (data && data.valor && urlArchivoSegura(data.valor)) {
        const qrUrl = urlArchivoSegura(data.valor);
        cont.innerHTML = `<img src="${escaparHtml(qrUrl)}" alt="Código QR de pago" class="max-h-72 object-contain rounded-lg shadow-sm">`;
        btnDesc.href = qrUrl;
        btnDesc.rel = 'noopener noreferrer';
        btnDesc.classList.remove('hidden');
    } else {
        cont.innerHTML = `<p class="text-xs text-yellow-700 font-semibold p-4">No se ha subido ningún código QR aún. Por favor consulta con un encargado.</p>`;
        btnDesc.classList.add('hidden');
    }
}

function cerrarModalQr() {
    document.getElementById('modalVerQr').classList.add('hidden');
}



const REGLAS_BUCKET = 'documentos-campamento';
const REGLAS_PATH = 'reglas-y-recomendaciones.pdf';

async function descargarDocumentoReglas() {
    const url = document.getElementById('btnDescargarReglas').dataset.documentoUrl;

    if (!url) {
        alert('Todavía no hay un documento disponible.');
        return;
    }

    const respuesta = await fetch(url);

    if (!respuesta.ok) {
        alert('No se pudo descargar el documento.');
        return;
    }

    const blob = await respuesta.blob();
    const objetoUrl = URL.createObjectURL(blob);
    const enlace = document.createElement('a');

    enlace.href = objetoUrl;
    enlace.download = 'Reglas_y_recomendaciones_JC2027.pdf';
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();

    setTimeout(() => URL.revokeObjectURL(objetoUrl), 1000);
}

async function cargarDocumentoReglasPublico() {
    const estado = document.getElementById('estadoReglasPublicas');
    const btnDescargar = document.getElementById('btnDescargarReglas');

    const { data } = db.storage.from(REGLAS_BUCKET).getPublicUrl(REGLAS_PATH);
    const url = data?.publicUrl || '';

    if (urlArchivoSegura(url)) {
        const urlSegura = urlArchivoSegura(url);
        estado.textContent = 'Documento disponible.';
        estado.className = 'text-xs text-green-600 text-center mt-3 font-semibold';

        btnDescargar.removeAttribute('aria-disabled');
        btnDescargar.classList.remove('opacity-50', 'pointer-events-none');
        btnDescargar.dataset.documentoUrl = urlSegura;
    } else {
        estado.textContent = 'Aún no hay un documento disponible.';
        estado.className = 'text-xs text-yellow-700 text-center mt-3 font-semibold';

        btnDescargar.href = '#';
        btnDescargar.setAttribute('aria-disabled', 'true');
        btnDescargar.classList.add('opacity-50', 'pointer-events-none');
    }
}

async function abrirDocumentoReglas() {
    const { data } = db.storage.from(REGLAS_BUCKET).getPublicUrl(REGLAS_PATH);
    const url = data?.publicUrl || '';
    const urlSegura = urlArchivoSegura(url);

    if (!urlSegura) {
        alert('Todavía no se ha publicado el documento de reglas y recomendaciones.');
        return;
    }

    const modal = document.getElementById('modalReglasCampamento');
    const visor = document.getElementById('visorReglasCampamento');

    visor.src = `${urlSegura}?v=${Date.now()}#toolbar=1`;
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    document.body.classList.add('overflow-hidden');
}

function cerrarDocumentoReglas() {
    const modal = document.getElementById('modalReglasCampamento');
    const visor = document.getElementById('visorReglasCampamento');

    visor.src = '';
    modal.classList.add('hidden');
    modal.classList.remove('flex');
    document.body.classList.remove('overflow-hidden');
}

cargarDocumentoReglasPublico();