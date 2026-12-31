let gestionesCampamento = [];
let solicitudSugerenciaInscrito = 0;
let sugerenciaInscritoAnterior = null;
let pagoCamaForzado = false;
let pagoInicialAntesCama = false;
let montoPagoInicialAntesCama = '';
let solicitudValidacionCama = 0;
let solicitudValidacionCamaEdicion = 0;

function escaparGestion(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, caracter => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[caracter]);
}

function parametrosGestion() {
    return {
        p_admin_id: String(adminSesion?.id || ''),
        p_password_hash: adminHashSesion
    };
}

async function obtenerEstadoCamasAdmin() {
    const { data, error } = await db.rpc('jc_camas_admin_estado', parametrosGestion());
    if (error) throw new Error(error.message);
    if (!data || typeof data !== 'object') {
        throw new Error('La base de datos devolvió un estado de camas inválido.');
    }
    return data;
}

function mostrarEstadoCamasInscripcion(texto, error = false) {
    const estado = document.getElementById('newCamasEstado');
    estado.textContent = texto;
    estado.classList.remove('hidden', 'text-amber-800', 'text-red-600', 'text-gray-600');
    estado.classList.add(error ? 'text-red-600' : 'text-amber-800');
}

function restablecerPagoCamaFormulario() {
    pagoCamaForzado = false;
    pagoInicialAntesCama = false;
    montoPagoInicialAntesCama = '';
    const checkbox = document.getElementById('newPagoInicial');
    checkbox.disabled = false;
    document.getElementById('newPagoInicialEtiqueta').textContent = 'Registrar un pago inicial con comprobante';
    document.getElementById('newPagoInicialDescripcion').textContent =
        'El comprobante quedará pendiente de revisión; no se sumará al saldo aprobado hasta que administración lo revise.';
    document.getElementById('newCamasEstado').classList.add('hidden');
    document.getElementById('newPagoCamaAviso').classList.add('hidden');
}

function configurarPagoCompletoCama(requerido, categoria) {
    const checkbox = document.getElementById('newPagoInicial');
    const monto = document.getElementById('newPagoInicialMonto');
    const aviso = document.getElementById('newPagoCamaAviso');
    if (requerido) {
        if (!pagoCamaForzado) {
            pagoInicialAntesCama = checkbox.checked;
            montoPagoInicialAntesCama = monto.value;
        }
        pagoCamaForzado = true;
        checkbox.checked = true;
        checkbox.disabled = true;
        monto.value = categoria?.es_manual
            ? document.getElementById('newPrecioManual').value
            : categoria?.precio || '';
        aviso.textContent = 'Este tipo exige el pago completo antes de confirmar la inscripción. El comprobante quedará pendiente de aprobación.';
        aviso.classList.remove('hidden');
        document.getElementById('newPagoInicialEtiqueta').textContent = 'Registrar el pago completo con comprobante';
        document.getElementById('newPagoInicialDescripcion').textContent =
            'La inscripción no se creará hasta que administración apruebe el pago completo.';
        if (typeof togglePagoInicialInscripcion === 'function') togglePagoInicialInscripcion(checkbox);
        return;
    }

    if (pagoCamaForzado) {
        pagoCamaForzado = false;
        checkbox.disabled = false;
        checkbox.checked = pagoInicialAntesCama;
        if (pagoInicialAntesCama) monto.value = montoPagoInicialAntesCama;
        pagoInicialAntesCama = false;
        montoPagoInicialAntesCama = '';
        document.getElementById('newPagoInicialEtiqueta').textContent = 'Registrar un pago inicial con comprobante';
        document.getElementById('newPagoInicialDescripcion').textContent =
            'El comprobante quedará pendiente de revisión; no se sumará al saldo aprobado hasta que administración lo revise.';
        if (typeof togglePagoInicialInscripcion === 'function') togglePagoInicialInscripcion(checkbox);
    }
    aviso.classList.add('hidden');
}

async function validarSeleccionCamaAdmin() {
    const solicitud = ++solicitudValidacionCama;
    const tipoId = document.getElementById('newTipoInscripcion').value;
    const categoria = tiposInscripcionGlobal.find(tipo => String(tipo.id) === String(tipoId));
    const estadoCupo = document.getElementById('newCamasEstado');
    if (!categoria?.incluye_cama) {
        estadoCupo.classList.add('hidden');
        configurarPagoCompletoCama(false, null);
        return;
    }

    const genero = document.getElementById('newGenero').value;
    if (!genero) {
        alert('Selecciona varón o mujer antes de elegir una categoría con cama.');
        document.getElementById('newTipoInscripcion').value = '';
        evaluarPrecioManual('', 'newDivPrecioManual');
        configurarPagoCompletoCama(false, null);
        estadoCupo.classList.add('hidden');
        return;
    }
    try {
        const estado = await obtenerEstadoCamasAdmin();
        if (solicitud !== solicitudValidacionCama ||
            document.getElementById('newTipoInscripcion').value !== tipoId ||
            document.getElementById('newGenero').value !== genero) return;
        const capacidad = genero === 'varon' ? estado.camas_varones : estado.camas_mujeres;
        const ocupadas = genero === 'varon' ? estado.ocupadas_varones : estado.ocupadas_mujeres;
        if (estado.configurada && ocupadas >= capacidad) {
            alert(`No se puede elegir esta modalidad: las camas para ${genero === 'varon' ? 'varones' : 'mujeres'} están completas.`);
            document.getElementById('newTipoInscripcion').value = '';
            evaluarPrecioManual('', 'newDivPrecioManual');
            configurarPagoCompletoCama(false, null);
            mostrarEstadoCamasInscripcion('Cupo completo para el género seleccionado.', true);
            return;
        }
        mostrarEstadoCamasInscripcion(estado.configurada
            ? `Camas restantes: ${Math.max(0, Number(capacidad) - Number(ocupadas))} de ${capacidad} (ocupadas: ${ocupadas}).`
            : 'No se configuró la capacidad de camas; se permitirá continuar sin límite hasta configurarla.');
        configurarPagoCompletoCama(!!estado.pago_completo_obligatorio, categoria);
    } catch (error) {
        if (solicitud !== solicitudValidacionCama) return;
        console.error('Error consultando cupos para la categoría seleccionada:', error);
        mostrarEstadoCamasInscripcion(`No se pudo validar la disponibilidad: ${error.message}`, true);
        alert(`No se pudo validar el cupo de camas: ${error.message}`);
        document.getElementById('newTipoInscripcion').value = '';
        evaluarPrecioManual('', 'newDivPrecioManual');
        configurarPagoCompletoCama(false, null);
    }
}

async function validarCupoCamaEdicion() {
    const solicitud = ++solicitudValidacionCamaEdicion;
    const selectTipo = document.getElementById('editInsTipoInscripcion');
    const selectGenero = document.getElementById('editInsGenero');
    const estado = document.getElementById('editInsCamasEstado');
    const tipoId = selectTipo.value;
    const categoria = tiposInscripcionGlobal.find(tipo => String(tipo.id) === String(selectTipo.value));
    if (!categoria?.incluye_cama) {
        estado.textContent = '';
        return true;
    }

    const genero = selectGenero.value;
    const categoriaOriginal = tiposInscripcionGlobal.find(
        tipo => String(tipo.id) === String(selectTipo.dataset.tipoOriginal || '')
    );
    const generoOriginal = selectGenero.dataset.generoOriginal || '';
    if (String(selectTipo.value) === String(selectTipo.dataset.tipoOriginal || '') &&
        genero === generoOriginal) {
        estado.textContent = '';
        return true;
    }
    if (!['varon', 'mujer'].includes(genero)) {
        alert('Para cambiar a una categoría con cama debes seleccionar varón o mujer.');
        selectTipo.value = selectTipo.dataset.tipoOriginal || '';
        evaluarPrecioManual(selectTipo.value, 'editDivPrecioManual');
        estado.textContent = '';
        return false;
    }

    try {
        const { data, error } = await db.rpc('jc_camas_estado_publico', { p_genero: genero });
        if (error) throw new Error(error.message);
        if (!data || typeof data !== 'object') throw new Error('La base de datos devolvió un estado de cupos inválido.');
        if (solicitud !== solicitudValidacionCamaEdicion ||
            selectTipo.value !== tipoId ||
            selectGenero.value !== genero) return false;
        const ocupadas = Math.max(0, Number(data?.ocupadas || 0) -
            (categoriaOriginal?.incluye_cama && generoOriginal === genero ? 1 : 0));
        if (data?.configurada && ocupadas >= Number(data.capacidad)) {
            alert(`No se puede elegir esta modalidad: las camas para ${genero === 'varon' ? 'varones' : 'mujeres'} están completas.`);
            selectTipo.value = selectTipo.dataset.tipoOriginal || '';
            evaluarPrecioManual(selectTipo.value, 'editDivPrecioManual');
            estado.textContent = 'Cupo completo para el género seleccionado.';
            return false;
        }
        estado.textContent = data?.configurada
            ? `Camas restantes tras el cambio: ${Math.max(0, Number(data.capacidad) - ocupadas)} de ${data.capacidad} (ocupadas: ${ocupadas}).`
            : 'La capacidad de camas aún no está configurada.';
        if (data?.pago_completo_obligatorio) {
            estado.textContent += ' La categoría requiere que el pago aprobado cubra el precio completo.';
        }
        return true;
    } catch (error) {
        if (solicitud !== solicitudValidacionCamaEdicion) return false;
        console.error('Error validando cupo de cama al editar inscripción:', error);
        alert(`No se pudo validar el cupo de camas: ${error.message}`);
        selectTipo.value = selectTipo.dataset.tipoOriginal || '';
        evaluarPrecioManual(selectTipo.value, 'editDivPrecioManual');
        estado.textContent = `No se pudo validar la disponibilidad: ${error.message}`;
        return false;
    }
}

async function cargarConfiguracionCamas() {
    const estado = document.getElementById('estadoConfiguracionCamas');
    if (!tienePermisoAdmin('categorias') && !tienePermisoAdmin('inscritosCrear')) return;
    estado.textContent = 'Cargando configuración de la gestión activa…';
    try {
        const datos = await obtenerEstadoCamasAdmin();
        const varones = document.getElementById('camasVarones');
        const mujeres = document.getElementById('camasMujeres');
        const pagoCompleto = document.getElementById('pagoCompletoCama');
        varones.value = datos.configurada ? datos.camas_varones : '';
        mujeres.value = datos.configurada ? datos.camas_mujeres : '';
        pagoCompleto.checked = !!datos.pago_completo_obligatorio;
        estado.textContent = datos.configurada
            ? `${datos.gestion_nombre}: varones ${Math.max(0, Number(datos.camas_varones) - Number(datos.ocupadas_varones))} camas restantes (${datos.ocupadas_varones}/${datos.camas_varones} ocupadas); mujeres ${Math.max(0, Number(datos.camas_mujeres) - Number(datos.ocupadas_mujeres))} restantes (${datos.ocupadas_mujeres}/${datos.camas_mujeres} ocupadas).`
            : `${datos.gestion_nombre}: aún no hay capacidades configuradas; las inscripciones con cama estarán sin límite.`;
        estado.classList.remove('text-red-600');
        estado.classList.add('text-amber-900');
    } catch (error) {
        console.error('Error cargando configuración de camas:', error);
        estado.textContent = `No se pudo cargar la configuración de camas: ${error.message}`;
        estado.classList.add('text-red-600');
    }
}

async function guardarConfiguracionCamas(event) {
    event.preventDefault();
    if (!tienePermisoAdmin('categorias')) return alert('No tienes permiso para configurar las camas.');
    const boton = document.getElementById('btnGuardarConfiguracionCamas');
    boton.disabled = true;
    let configuracionGuardada = false;
    try {
        const { error } = await db.rpc('jc_camas_configurar', {
            ...parametrosGestion(),
            p_camas_varones: Number(document.getElementById('camasVarones').value),
            p_camas_mujeres: Number(document.getElementById('camasMujeres').value),
            p_pago_completo_obligatorio: document.getElementById('pagoCompletoCama').checked
        });
        if (error) throw new Error(error.message);
        configuracionGuardada = true;
        await cargarConfiguracionCamas();
        let errorAuditoria = null;
        try {
            await registrarLogAuditoria('Configuración de camas', 'Categorías', 'Actualizó cupos por género y el requisito de pago completo.');
        } catch (error) {
            console.error('Error registrando auditoría de configuración de camas:', error);
            errorAuditoria = error.message;
        }
        alert(errorAuditoria
            ? 'La configuración se guardó, pero no se pudo registrar la auditoría.'
            : 'Configuración de camas guardada para la gestión activa.');
        await validarSeleccionCamaAdmin();
    } catch (error) {
        console.error('Error guardando configuración de camas:', error);
        alert(configuracionGuardada
            ? `La configuración ya se guardó. Actualiza el panel antes de repetir la operación. Detalle: ${error.message}`
            : `No se pudo guardar la configuración: ${error.message}`);
    } finally {
        boton.disabled = false;
    }
}

async function crearPreinscripcionCama(datos, monto, comprobante, observaciones) {
    if (!comprobante || !validarArchivo(comprobante)) {
        throw new Error('Adjunta un comprobante válido para el pago completo.');
    }
    const archivo = await optimizarYComprimirImagen(comprobante);
    const ruta = `inscripcion_${nombreArchivoAleatorio(archivo)}`;
    const { error: errorCarga } = await db.storage.from('comprobantes').upload(ruta, archivo);
    if (errorCarga) throw new Error(`No se pudo subir el comprobante: ${errorCarga.message}`);

    const { data: urlData } = db.storage.from('comprobantes').getPublicUrl(ruta);
    const { data, error } = await db.rpc('jc_cama_preinscripcion_crear', {
        ...parametrosGestion(),
        p_datos: datos,
        p_monto: monto,
        p_comprobante_url: urlData.publicUrl,
        p_observaciones: observaciones || null
    });
    if (error) {
        const { error: errorLimpieza } = await db.storage.from('comprobantes').remove([ruta]);
        if (errorLimpieza) console.error('No se pudo limpiar el comprobante de una preinscripción fallida:', errorLimpieza);
        throw new Error(error.message);
    }
    if (!data?.id) {
        const { error: errorLimpieza } = await db.storage.from('comprobantes').remove([ruta]);
        if (errorLimpieza) console.error('No se pudo limpiar el comprobante de una preinscripción sin respuesta:', errorLimpieza);
        throw new Error('La base de datos no confirmó la preinscripción.');
    }
    return data;
}

async function cargarPreinscripcionesCama() {
    const tbody = document.getElementById('tblPreinscripcionesCama');
    const estado = document.getElementById('estadoPreinscripcionesCama');
    if (!tbody || !estado || !tienePermisoAdmin('solicitudes')) return;
    try {
        const { data, error } = await db.rpc('jc_cama_preinscripciones_listar', parametrosGestion());
        if (error) throw new Error(error.message);
        if (!Array.isArray(data)) throw new Error('La base de datos devolvió una lista inválida.');
        const puedeInscribir = tienePermisoAdmin('inscritosCrear');
        tbody.innerHTML = data.map(preinscripcion => {
            const comprobante = urlArchivoSegura(preinscripcion.comprobante_url);
            const accion = preinscripcion.estado === 'pendiente'
                ? `<div class="flex gap-1">
                    <button type="button" ${puedeInscribir ? '' : 'disabled title="También necesitas permiso para crear inscritos"'} onclick="procesarPreinscripcionCama(decodeURIComponent('${argumentoSeguroJs(preinscripcion.id)}'), 'aprobar', this)" class="rounded bg-green-700 px-2 py-1 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">Aprobar pago</button>
                    <button type="button" onclick="procesarPreinscripcionCama(decodeURIComponent('${argumentoSeguroJs(preinscripcion.id)}'), 'rechazar', this)" class="rounded bg-red-700 px-2 py-1 font-bold text-white">Rechazar</button>
                </div>`
                : `<button type="button" ${puedeInscribir ? '' : 'disabled title="También necesitas permiso para crear inscritos"'} onclick="procesarPreinscripcionCama(decodeURIComponent('${argumentoSeguroJs(preinscripcion.id)}'), 'admitir', this)" class="rounded bg-indigo-700 px-2 py-1 font-bold text-white disabled:cursor-not-allowed disabled:opacity-50">Admitir</button>`;
            const estadoLabel = preinscripcion.estado === 'pendiente'
                ? 'Pendiente de revisión'
                : 'En espera; pago aprobado';
            return `<tr>
                <td class="p-2">${escaparGestion(formatearFechaHora24(preinscripcion.created_at))}</td>
                <td class="p-2"><strong>${escaparGestion(preinscripcion.ci)}</strong><br>${escaparGestion(preinscripcion.nombre_completo)}</td>
                <td class="p-2">${escaparGestion(preinscripcion.genero)}<br>${escaparGestion(preinscripcion.categoria_nombre)}</td>
                <td class="p-2">Bs ${escaparGestion(preinscripcion.monto_pagado)} / ${escaparGestion(preinscripcion.monto_total)}<br>${escaparGestion(preinscripcion.pago_estado)}</td>
                <td class="p-2">${comprobante ? `<a href="${escaparGestion(comprobante)}" target="_blank" rel="noopener noreferrer" class="font-bold text-blue-700 underline">Ver comprobante</a>` : 'Sin archivo'}</td>
                <td class="p-2"><div class="mb-1">${estadoLabel}</div>${accion}</td>
            </tr>`;
        }).join('');
        estado.textContent = data.length ? `${data.length} preinscripción(es) pendiente(s) o en lista de espera.` : 'No hay preinscripciones ni personas en lista de espera.';
    } catch (error) {
        console.error('Error cargando preinscripciones de cama:', error);
        tbody.innerHTML = '';
        estado.textContent = `No se pudo cargar la lista de espera: ${error.message}`;
        estado.classList.add('text-red-600');
    }
}

async function procesarPreinscripcionCama(id, accion, boton) {
    if (!tienePermisoAdmin('solicitudes')) return alert('No tienes permiso para gestionar solicitudes.');
    if (boton?.disabled) return;
    const mensajes = {
        aprobar: 'Aprobar el pago completo. Si ya no quedan camas, la persona pasará a la lista de espera sin reservar una cama.',
        rechazar: 'Rechazar el comprobante de pago.',
        admitir: 'Admitir a la persona y crear su inscripción con cama.'
    };
    if (!confirm(mensajes[accion] || 'Continuar con esta acción?')) return;
    if (boton) boton.disabled = true;
    let resultadoProcesado = null;
    try {
        const { data, error } = await db.rpc('jc_cama_preinscripcion_resolver', {
            ...parametrosGestion(),
            p_preinscripcion_id: id,
            p_accion: accion
        });
        if (error) throw new Error(error.message);
        resultadoProcesado = data;
        let errorAuditoria = null;
        try {
            await registrarLogAuditoria('Revisión de preinscripción con cama', 'Inscritos', `${accion}: ${data?.estado || 'procesada'}.`);
        } catch (error) {
            console.error('Error registrando auditoría de revisión de preinscripción:', error);
            errorAuditoria = error.message;
        }
        await cargarTodoElDashboard();
        const mensajesResultado = {
            en_espera: 'Pago aprobado. La persona está en lista de espera y todavía no tiene una cama reservada.',
            inscrito: 'Inscripción confirmada y pago aprobado.',
            rechazada: 'Comprobante rechazado.'
        };
        const mensaje = mensajesResultado[data?.estado] || 'Preinscripción actualizada.';
        alert(errorAuditoria ? `${mensaje}\n\nNo se pudo registrar la auditoría.` : mensaje);
    } catch (error) {
        console.error('Error procesando preinscripción con cama:', error);
        alert(resultadoProcesado
            ? `La acción ya se completó (${resultadoProcesado.estado}). No la repitas. Actualiza el panel. Detalle: ${error.message}`
            : `No se pudo procesar la preinscripción: ${error.message}`);
    } finally {
        if (boton) boton.disabled = false;
    }
}

function mostrarMensajeGestion(elemento, texto, error = false) {
    elemento.textContent = texto;
    elemento.classList.toggle('text-red-600', error);
    elemento.classList.toggle('text-emerald-700', !error);
}

function mostrarEstadoSugerenciaInscrito(texto, error = false) {
    const estado = document.getElementById('newCiGestionEstado');
    estado.textContent = texto;
    estado.classList.remove('hidden', 'text-red-600', 'text-gray-600');
    estado.classList.add(error ? 'text-red-600' : 'text-gray-600');
}

function limpiarSugerenciaInscrito() {
    solicitudSugerenciaInscrito++;
    sugerenciaInscritoAnterior = null;
    document.getElementById('newCiGestionSugerencia').classList.add('hidden');
    const estado = document.getElementById('newCiGestionEstado');
    estado.textContent = '';
    estado.classList.add('hidden');
}

async function consultarInscritoAnteriorPorCi() {
    const ciInput = document.getElementById('newCi');
    const ci = ciInput.value.trim();
    const solicitud = ++solicitudSugerenciaInscrito;
    sugerenciaInscritoAnterior = null;
    document.getElementById('newCiGestionSugerencia').classList.add('hidden');
    if (!ci || !tienePermisoAdmin('inscritosCrear')) {
        mostrarEstadoSugerenciaInscrito('', false);
        document.getElementById('newCiGestionEstado').classList.add('hidden');
        return;
    }

    mostrarEstadoSugerenciaInscrito('Revisando gestiones anteriores...');
    try {
        const { data, error } = await db.rpc('jc_gestion_sugerir_inscrito', {
            ...parametrosGestion(),
            p_ci: ci
        });
        if (error) throw new Error(error.message);
        if (solicitud !== solicitudSugerenciaInscrito || ciInput.value.trim() !== ci) return;
        if (!data) {
            mostrarEstadoSugerenciaInscrito('No se encontró una inscripción anterior con este C.I.');
            return;
        }
        if (!data.datos || typeof data.datos !== 'object') {
            throw new Error('La base de datos devolvió datos históricos inválidos.');
        }

        sugerenciaInscritoAnterior = data;
        document.getElementById('newCiGestionTexto').textContent =
            `Encontramos datos de ${data.datos.nombre_completo || 'esta persona'} en la gestión ${data.gestion_nombre}. Puedes rellenar sus datos personales y de contacto; equipo, categoría, staff y pago se definirán para esta gestión.`;
        document.getElementById('newCiGestionSugerencia').classList.remove('hidden');
        document.getElementById('newCiGestionEstado').classList.add('hidden');
    } catch (error) {
        if (solicitud !== solicitudSugerenciaInscrito) return;
        console.error('Error consultando inscripción de gestiones anteriores:', error);
        mostrarEstadoSugerenciaInscrito(`No se pudieron consultar las gestiones anteriores: ${error.message}`, true);
    }
}

function usarDatosInscritoAnterior() {
    const datos = sugerenciaInscritoAnterior?.datos;
    if (!datos) return;

    mostrarFotoHistoricaNuevaInscripcion(datos.foto_perfil_url);
    const asignar = (id, valor) => {
        if (valor !== null && valor !== undefined) {
            document.getElementById(id).value = String(valor);
        }
    };
    asignar('newNombre', datos.nombre_completo);
    asignar('newGenero', datos.genero);
    if (datos.fecha_nacimiento) {
        const fecha = formatearFechaLatina(datos.fecha_nacimiento);
        if (fecha !== '-') asignar('newFechaNac', fecha);
    }
    asignar('newTel', datos.telefono);
    asignar('newTalla', datos.talla_polera);
    asignar('newActividad', datos.actividad_favorita);
    asignar('newHabilidad', datos.habilidad_especial);
    if (typeof datos.sabe_nadar === 'boolean') {
        asignar('newSabeNadar', String(datos.sabe_nadar));
    }
    asignar('newTutorNombre', datos.tutor_nombre);
    asignar('newTutorTel', datos.tutor_telefono);
    asignar('newEmergencia', datos.contacto_emergencia);
    asignar('newAlergias', datos.alergias_medicina);
    if (datos.celula !== null && datos.celula !== undefined) {
        asignarCelula('newCelula', 'newCelulaOtra', datos.celula);
    }

    if (typeof datos.es_menor === 'boolean') {
        document.getElementById('newEsMenor').checked = datos.es_menor;
    }
    calcularEdadDesdeFecha('newFechaNac', 'newEdadVal', 'newSecTutor');
    if (!document.getElementById('newFechaNac').value) {
        document.getElementById('newSecTutor').classList.toggle(
            'hidden',
            !document.getElementById('newEsMenor').checked
        );
    }
    actualizarVisibilidadTutorInscripcionAdmin();

    limpiarSugerenciaInscrito();
    mostrarEstadoSugerenciaInscrito('Se copiaron los datos anteriores. Revísalos antes de guardar.');
}

async function cargarGestionesCampamentoAdmin() {
    if (!adminSesion || !tienePermisoAdmin('gestiones')) return false;
    const mensaje = document.getElementById('jcGestionMensaje');
    try {
        const { data, error } = await db.rpc('jc_gestion_listar', parametrosGestion());
        if (error) throw new Error(error.message);
        if (!Array.isArray(data?.gestiones)) throw new Error('La base de datos devolvió una lista inválida.');
        gestionesCampamento = data.gestiones;
        const selector = document.getElementById('jcGestionSelector');
        selector.innerHTML = gestionesCampamento.map(gestion =>
            `<option value="${escaparGestion(gestion.id)}" ${gestion.activa ? 'selected' : ''}>${escaparGestion(gestion.nombre)}${gestion.activa ? ' · Activa' : ''}</option>`
        ).join('');
        actualizarBotonesGestionSeleccionada();
        const actual = gestionesCampamento.find(gestion => gestion.activa);
        mostrarMensajeGestion(mensaje, actual ? `Gestión activa: ${actual.nombre}.` : 'No hay una gestión activa.', !actual);
        return true;
    } catch (error) {
        console.error('Error cargando gestiones del campamento:', error);
        mostrarMensajeGestion(mensaje, `No se pudieron cargar las gestiones: ${error.message}`, true);
        return false;
    }
}

function actualizarBotonesGestionSeleccionada() {
    const seleccionada = gestionesCampamento.find(
        gestion => gestion.id === document.getElementById('jcGestionSelector').value
    );
    document.getElementById('jcGestionRenombrar').disabled = !seleccionada;
    document.getElementById('jcGestionEliminar').disabled = !seleccionada || seleccionada.activa;
}

async function renombrarGestionSeleccionada() {
    const id = document.getElementById('jcGestionSelector').value;
    const seleccionada = gestionesCampamento.find(gestion => gestion.id === id);
    if (!seleccionada) return;
    const entrada = window.prompt(`Nuevo nombre para ${seleccionada.nombre}:`, seleccionada.nombre);
    if (entrada === null) return;
    const nombre = entrada.trim();
    if (!nombre) {
        mostrarMensajeGestion(document.getElementById('jcGestionMensaje'), 'Escribe un nombre para la gestión.', true);
        return;
    }
    if (nombre.length > 100) {
        mostrarMensajeGestion(document.getElementById('jcGestionMensaje'), 'El nombre no puede superar los 100 caracteres.', true);
        return;
    }
    if (nombre === seleccionada.nombre) return;

    const boton = document.getElementById('jcGestionRenombrar');
    boton.disabled = true;
    try {
        const { error } = await db.rpc('jc_gestion_renombrar', {
            ...parametrosGestion(),
            p_gestion_id: id,
            p_nombre: nombre
        });
        if (error) throw new Error(error.message);
        const listaActualizada = await cargarGestionesCampamentoAdmin();
        if (listaActualizada) {
            document.getElementById('jcGestionSelector').value = id;
            actualizarBotonesGestionSeleccionada();
        }
        mostrarMensajeGestion(
            document.getElementById('jcGestionMensaje'),
            listaActualizada
                ? `${seleccionada.nombre} ahora se llama ${nombre}.`
                : `La gestión se renombró, pero no se pudo actualizar la lista. Actualiza el panel.`,
            !listaActualizada
        );
    } catch (error) {
        console.error('Error renombrando gestión:', error);
        mostrarMensajeGestion(document.getElementById('jcGestionMensaje'), `No se pudo cambiar el nombre: ${error.message}`, true);
    } finally {
        actualizarBotonesGestionSeleccionada();
    }
}

async function activarGestionSeleccionada() {
    const id = document.getElementById('jcGestionSelector').value;
    const seleccionada = gestionesCampamento.find(gestion => gestion.id === id);
    if (!seleccionada || seleccionada.activa) return;
    if (!confirm(`¿Abrir ${seleccionada.nombre}? La gestión actual se guardará y sus datos se conservarán.`)) return;
    const boton = document.getElementById('jcGestionActivar');
    boton.disabled = true;
    try {
        const { error } = await db.rpc('jc_gestion_activar', {
            ...parametrosGestion(),
            p_gestion_id: id
        });
        if (error) throw new Error(error.message);
        await recargarDatosGestion();
        mostrarMensajeGestion(document.getElementById('jcGestionMensaje'), `${seleccionada.nombre} quedó activa.`);
    } catch (error) {
        console.error('Error activando gestión:', error);
        mostrarMensajeGestion(document.getElementById('jcGestionMensaje'), `No se pudo abrir la gestión: ${error.message}`, true);
    } finally {
        boton.disabled = false;
    }
}

async function eliminarGestionSeleccionada() {
    const id = document.getElementById('jcGestionSelector').value;
    const seleccionada = gestionesCampamento.find(gestion => gestion.id === id);
    if (!seleccionada || seleccionada.activa) return;
    if (!confirm(`¿Eliminar permanentemente la gestión ${seleccionada.nombre}? Se borrarán sus respaldos y datos asociados. Esta acción no se puede deshacer.`)) return;
    const boton = document.getElementById('jcGestionEliminar');
    boton.disabled = true;
    try {
        const { error } = await db.rpc('jc_gestion_eliminar', {
            ...parametrosGestion(),
            p_gestion_id: id
        });
        if (error) throw new Error(error.message);
        gestionesCampamento = gestionesCampamento.filter(gestion => gestion.id !== id);
        const listaActualizada = await cargarGestionesCampamentoAdmin();
        mostrarMensajeGestion(
            document.getElementById('jcGestionMensaje'),
            listaActualizada
                ? `${seleccionada.nombre} fue eliminada permanentemente.`
                : `${seleccionada.nombre} fue eliminada, pero no se pudo actualizar la lista. Actualiza el panel.`,
            !listaActualizada
        );
    } catch (error) {
        console.error('Error eliminando gestión:', error);
        mostrarMensajeGestion(document.getElementById('jcGestionMensaje'), `No se pudo eliminar la gestión: ${error.message}`, true);
    } finally {
        actualizarBotonesGestionSeleccionada();
    }
}

async function crearGestion(event) {
    event.preventDefault();
    const nombre = document.getElementById('jcGestionNuevoNombre').value.trim();
    if (!nombre) return;
    if (!confirm(`Crear ${nombre} y activarla ahora? Los datos de la gestión actual se archivarán sin borrarse.`)) return;
    const boton = document.getElementById('jcGestionCrear');
    boton.disabled = true;
    try {
        const { error } = await db.rpc('jc_gestion_crear', {
            ...parametrosGestion(),
            p_nombre: nombre
        });
        if (error) throw new Error(error.message);
        document.getElementById('jcGestionNuevaForm').reset();
        await recargarDatosGestion();
        mostrarMensajeGestion(document.getElementById('jcGestionMensaje'), `${nombre} fue creada y está activa.`);
    } catch (error) {
        console.error('Error creando gestión:', error);
        mostrarMensajeGestion(document.getElementById('jcGestionMensaje'), `No se pudo crear la gestión: ${error.message}`, true);
    } finally {
        boton.disabled = false;
    }
}

async function buscarInscritosGestionesAnteriores(event) {
    event?.preventDefault();
    const tbody = document.getElementById('jcGestionResultados');
    const status = document.getElementById('jcGestionBusquedaMensaje');
    tbody.innerHTML = '';
    mostrarMensajeGestion(status, 'Buscando...');
    try {
        const { data, error } = await db.rpc('jc_gestion_buscar_inscritos', {
            ...parametrosGestion(),
            p_busqueda: document.getElementById('jcGestionBusqueda').value.trim()
        });
        if (error) throw new Error(error.message);
        if (!Array.isArray(data)) throw new Error('La búsqueda devolvió un formato inválido.');
        tbody.innerHTML = data.map(persona => `
            <tr>
                <td class="p-2">${escaparGestion(persona.ci)}</td>
                <td class="p-2">${escaparGestion(persona.nombre_completo)}</td>
                <td class="p-2">${escaparGestion(persona.gestion_nombre)}</td>
                <td class="p-2"><button type="button" class="rounded-lg bg-indigo-700 px-3 py-1.5 font-bold text-white" data-reactivar-inscrito="${escaparGestion(persona.id)}" data-gestion-origen="${escaparGestion(persona.gestion_id)}">Reactivar</button></td>
            </tr>`).join('');
        mostrarMensajeGestion(status, data.length ? `${data.length} registro(s) encontrados.` : 'No se encontraron registros anteriores.');
    } catch (error) {
        console.error('Error buscando inscritos de gestiones anteriores:', error);
        mostrarMensajeGestion(status, `No se pudo completar la búsqueda: ${error.message}`, true);
    }
}

async function reactivarInscritoAnterior(id, gestionId) {
    const button = document.querySelector(`[data-reactivar-inscrito="${CSS.escape(id)}"][data-gestion-origen="${CSS.escape(gestionId)}"]`);
    if (button?.disabled) return;
    if (!confirm('¿Crear una inscripción nueva con los datos personales del registro anterior? No se copiarán sus pagos, equipo ni resultados.')) return;
    if (button) button.disabled = true;
    try {
        const { error } = await db.rpc('jc_gestion_rehabilitar_inscrito', {
            ...parametrosGestion(),
            p_gestion_origen_id: gestionId,
            p_inscrito_id: id
        });
        if (error) throw new Error(error.message);
        await cargarTodoElDashboard();
        await buscarInscritosGestionesAnteriores();
        mostrarMensajeGestion(document.getElementById('jcGestionBusquedaMensaje'), 'Campamentista reactivado en la gestión actual.');
    } catch (error) {
        console.error('Error reactivando campamentista:', error);
        mostrarMensajeGestion(document.getElementById('jcGestionBusquedaMensaje'), `No se pudo reactivar: ${error.message}`, true);
    } finally {
        if (button) button.disabled = false;
    }
}

async function recargarDatosGestion() {
    await cargarTodoElDashboard();
    await cargarGestionesCampamentoAdmin();
    if (tienePermisoAdmin('categorias')) await cargarConfiguracionCamas();
    if (typeof inicializarCompetencias === 'function') await inicializarCompetencias();
}

document.getElementById('jcGestionActivar').addEventListener('click', activarGestionSeleccionada);
document.getElementById('jcGestionRenombrar').addEventListener('click', renombrarGestionSeleccionada);
document.getElementById('jcGestionEliminar').addEventListener('click', eliminarGestionSeleccionada);
document.getElementById('jcGestionSelector').addEventListener('change', actualizarBotonesGestionSeleccionada);
document.getElementById('jcGestionNuevaForm').addEventListener('submit', crearGestion);
document.getElementById('jcGestionBuscarForm').addEventListener('submit', buscarInscritosGestionesAnteriores);
const ciInscripcionInput = document.getElementById('newCi');
ciInscripcionInput.addEventListener('input', limpiarSugerenciaInscrito);
ciInscripcionInput.addEventListener('blur', consultarInscritoAnteriorPorCi);
document.getElementById('newCiGestionUsar').addEventListener('click', usarDatosInscritoAnterior);
document.querySelector('#formContenedorCampamentista form').addEventListener('reset', limpiarSugerenciaInscrito);
document.getElementById('jcGestionResultados').addEventListener('click', event => {
    const button = event.target.closest('[data-reactivar-inscrito]');
    if (button) reactivarInscritoAnterior(button.dataset.reactivarInscrito, button.dataset.gestionOrigen);
});
document.getElementById('navCategorias').addEventListener('click', cargarConfiguracionCamas);
document.getElementById('formConfiguracionCamas').addEventListener('submit', guardarConfiguracionCamas);
document.getElementById('newTipoInscripcion').addEventListener('change', validarSeleccionCamaAdmin);
document.getElementById('newGenero').addEventListener('change', validarSeleccionCamaAdmin);
document.getElementById('editInsTipoInscripcion').addEventListener('change', validarCupoCamaEdicion);
document.getElementById('editInsGenero').addEventListener('change', validarCupoCamaEdicion);
document.getElementById('newPrecioManual').addEventListener('input', () => {
    if (pagoCamaForzado) {
        document.getElementById('newPagoInicialMonto').value = document.getElementById('newPrecioManual').value;
    }
});
document.querySelector('#formContenedorCampamentista form').addEventListener('reset', restablecerPagoCamaFormulario);
