const CLAVE_CONFIG_CAMPOS_INSCRIPCION = 'campos_inscripcion';

const CAMPOS_CONFIGURABLES_INSCRIPCION = [
    { key: 'foto_perfil_url', label: 'Foto de perfil', admin: { wrapper: 'newFotoPerfilContenedor', input: 'newFotoPerfil', required: false }, portal: { wrapper: 'secFotoPerfilPortal', input: 'archivoFotoPerfil', required: true } },
    { key: 'telefono', label: 'Teléfono / WhatsApp', admin: { wrapper: 'newCampoTelefono', input: 'newTel', required: false }, portal: { wrapper: 'portalCampoTelefono', input: 'usrTelefono', required: true } },
    { key: 'fecha_nacimiento', label: 'Fecha de nacimiento', admin: { wrapper: 'newCampoFechaNac', input: 'newFechaNac', required: false }, portal: { wrapper: 'portalCampoFechaNac', input: 'usrFechaNac', required: true } },
    { key: 'celula', label: 'Célula', admin: { wrapper: 'newCampoCelula', input: 'newCelula', required: false }, portal: { wrapper: 'portalCampoCelula', input: 'usrCelula', required: false } },
    { key: 'talla_polera', label: 'Talla de polera', admin: { wrapper: 'newCampoTalla', input: 'newTalla', required: false }, portal: { wrapper: 'portalCampoTalla', input: 'usrTalla', required: true } },
    { key: 'tipo_inscripcion_id', label: 'Tipo de inscripción', admin: { wrapper: 'newCampoTipoInscripcion', input: 'newTipoInscripcion', required: false }, portal: { wrapper: 'portalCampoTipoInscripcion', input: 'usrTipoInscripcion', required: false } },
    { key: 'actividad_favorita', label: 'Actividad favorita', admin: { wrapper: 'newCampoActividad', input: 'newActividad', required: false }, portal: { wrapper: 'portalCampoActividad', input: 'usrActividad', required: false } },
    { key: 'habilidad_especial', label: 'Habilidad o talento', admin: { wrapper: 'newCampoHabilidad', input: 'newHabilidad', required: false }, portal: { wrapper: 'portalCampoHabilidad', input: 'usrHabilidad', required: false } },
    { key: 'sabe_nadar', label: '¿Sabe nadar?', admin: { wrapper: 'newCampoSabeNadar', input: 'newSabeNadar', required: true }, portal: { wrapper: 'portalCampoSabeNadar', input: 'usrSabeNadar', required: true } },
    { key: 'contacto_emergencia', label: 'Contacto de emergencia', admin: { wrapper: 'newCampoEmergencia', input: 'newEmergencia', required: false }, portal: { wrapper: 'portalCampoEmergencia', input: 'usrEmergencia', required: true } },
    { key: 'alergias_medicina', label: 'Alergias o medicamentos', admin: { wrapper: 'newCampoAlergias', input: 'newAlergias', required: false }, portal: { wrapper: 'portalCampoAlergias', input: 'usrAlergias', required: false } },
    { key: 'tutor_nombre', label: 'Nombre del tutor', admin: { wrapper: 'newCampoTutorNombre', input: 'newTutorNombre', required: false }, portal: { wrapper: 'portalCampoTutorNombre', input: 'usrTutorNombre', required: true } },
    { key: 'tutor_telefono', label: 'Teléfono del tutor', admin: { wrapper: 'newCampoTutorTelefono', input: 'newTutorTel', required: false }, portal: { wrapper: 'portalCampoTutorTelefono', input: 'usrTutorTel', required: true } }
];

function crearConfiguracionCamposInscripcionPredeterminada() {
    return {
        version: 1,
        fields: Object.fromEntries(CAMPOS_CONFIGURABLES_INSCRIPCION.map(campo => [
            campo.key,
            Object.fromEntries(['admin', 'portal'].map(superficie => [
                superficie,
                { visible: true, required: campo[superficie].required }
            ]))
        ]))
    };
}

function normalizarConfiguracionCamposInscripcion(valor) {
    let entrada = valor;
    if (typeof entrada === 'string') {
        try {
            entrada = JSON.parse(entrada);
        } catch {
            throw new Error('La configuración de campos de inscripción no contiene JSON válido.');
        }
    }
    if (entrada !== null && (typeof entrada !== 'object' || Array.isArray(entrada))) {
        throw new Error('La configuración de campos de inscripción tiene un formato inválido.');
    }

    const predeterminada = crearConfiguracionCamposInscripcionPredeterminada();
    const campos = entrada?.fields;
    for (const campo of CAMPOS_CONFIGURABLES_INSCRIPCION) {
        for (const superficie of ['admin', 'portal']) {
            const guardado = campos?.[campo.key]?.[superficie];
            if (!guardado || typeof guardado !== 'object') continue;
            predeterminada.fields[campo.key][superficie] = {
                visible: typeof guardado.visible === 'boolean' ? guardado.visible : true,
                required: typeof guardado.required === 'boolean'
                    ? guardado.required
                    : campo[superficie].required
            };
        }
    }
    return predeterminada;
}

function obtenerConfiguracionCampoInscripcion(configuracion, key, superficie) {
    const campo = CAMPOS_CONFIGURABLES_INSCRIPCION.find(item => item.key === key);
    return configuracion?.fields?.[key]?.[superficie] || {
        visible: true,
        required: campo?.[superficie]?.required || false
    };
}
