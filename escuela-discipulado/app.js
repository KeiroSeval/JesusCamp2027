const SUPABASE_URL = 'https://bpwsdgkafjnsgfilbfgg.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJwd3NkZ2thZmpuc2dmaWxiZmdnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTIxODM1NzUsImV4cCI6MjEwNzc1OTU3NX0.rnSg8vNFpAuwNfECYwfyynERKwv3CJ7CGZRhAKbyDDM';
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const ATTENDANCE_STATES = [
    ['presente', 'Presente'],
    ['tardanza', 'Tardanza'],
    ['justificado', 'Justificado'],
    ['ausente', 'Ausente']
];

let adminSession = null;
let adminPasswordHash = null;
let schoolAccess = null;
let pendingFirstLogin = false;
let churchData = {
    config: { nombre_escuela: 'Escuela de discipulado', nota_minima: 0, nota_maxima: 100 },
    personas: [], grupos: [], periodos: [], matriculas: [], reuniones: [],
    asistencias: [], evaluaciones: [], notas: [], inscritos: [], fuentes_jc: [], feriados: []
};
let toastTimer;

const byId = id => document.getElementById(id);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character]);

function showMessage(elementId, message, success = false) {
    const element = byId(elementId);
    element.textContent = message;
    element.classList.toggle('success', success);
}

function showToast(message, error = false) {
    const element = byId('globalMessage');
    element.textContent = message;
    element.classList.toggle('error', error);
    element.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove('visible'), 3500);
}

function formatDate(value) {
    if (!value) return '—';
    const [year, month, day] = String(value).slice(0, 10).split('-');
    return `${day}/${month}/${year}`;
}

function localDate() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

async function hashPassword(value) {
    const bytes = new TextEncoder().encode(value);
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function escuelaRpc(functionName, args = {}) {
    const { data, error } = await db.rpc(functionName, {
        p_usuario_id: adminSession.id,
        p_password_hash: adminPasswordHash,
        ...args
    });
    if (error) throw new Error(error.message || 'No se pudo completar la operación.');
    return data;
}

async function login(event) {
    event.preventDefault();
    showMessage('loginMessage', 'Validando acceso...');
    const user = byId('loginUser').value.trim();
    const passwordHash = await hashPassword(byId('loginPassword').value);
    const { data: admin, error } = await db.rpc('im_login', {
        p_usuario: user,
        p_password_hash: passwordHash
    });

    if (error) {
        console.error('Error validando el acceso a Escuela de discipulado:', error);
        showMessage(
            'loginMessage',
            error.message === 'Usuario o contraseña incorrectos.'
                ? 'Usuario o contraseña incorrectos.'
                : 'No se pudo validar el acceso. Revisa tu conexión e inténtalo nuevamente.'
        );
        return;
    }
    if (!admin) {
        showMessage('loginMessage', 'Usuario o contraseña incorrectos.');
        return;
    }
    const access = admin.accesos?.find(item => item.proyecto_clave === 'escuela_discipulado');
    if (!access) {
        showMessage('loginMessage', 'Tu cuenta no tiene acceso a Escuela de discipulado. Solicítalo a Iglesia MRMPH.');
        return;
    }

    adminSession = admin;
    adminPasswordHash = passwordHash;
    schoolAccess = access;
    byId('adminName').textContent = admin.nombre;
    byId('adminName').classList.remove('hidden');
    byId('logoutButton').classList.remove('hidden');
    byId('loginSection').classList.add('hidden');
    if (admin.debe_cambiar_password) {
        pendingFirstLogin = true;
        byId('firstLoginSection').classList.remove('hidden');
        return;
    }
    await continueLogin();
}

async function continueLogin() {
    pendingFirstLogin = false;
    byId('firstLoginSection').classList.add('hidden');
    byId('openPasswordChange').classList.remove('hidden');
    if (schoolAccess.rol_codigo === 'alumno') {
        try {
            const data = await escuelaRpc('ed_alumno_cargar');
            renderStudentPortal(data);
            byId('studentSection').classList.remove('hidden');
        } catch (error) {
            console.error('Error cargando el portal del alumno:', error);
            showToast(`No se pudo cargar tu información: ${error.message}`, true);
        }
        return;
    }
    byId('appSection').classList.remove('hidden');
    byId('meetingDate').value = localDate();
    byId('evaluationDate').value = localDate();
    byId('navAdministradores').classList.toggle('hidden', schoolAccess.rol_codigo !== 'admin' && !adminSession.central_admin);
    byId('holidayForm').classList.toggle('hidden', schoolAccess.rol_codigo !== 'admin' && !adminSession.central_admin);
    try {
        await refreshData();
    } catch (errorCarga) {
        console.error('Error cargando Escuela de discipulado:', errorCarga);
        byId('syncStateLabel').textContent = 'Sin conexión';
        showToast(`No se pudo cargar el módulo: ${errorCarga.message}`, true);
    }
}

async function refreshData() {
    const data = await escuelaRpc('ed_cargar');
    if (!data || !Array.isArray(data.personas) || !Array.isArray(data.grupos)) {
        throw new Error('La respuesta de la base de datos no tiene el formato esperado.');
    }
    const { data: extension, error } = await db.rpc('ed_extension_cargar', {
        p_usuario_id: adminSession.id,
        p_password_hash: adminPasswordHash
    });
    if (error) throw new Error(error.message);
    churchData = { ...churchData, ...data, ...extension };
    renderAll();
    byId('syncStateLabel').textContent = 'Datos sincronizados';
}

async function saveData(type, payload) {
    if (type === 'persona') {
        return escuelaRpc('ed_guardar_persona_global', { p_datos: payload });
    }
    return escuelaRpc('ed_guardar', { p_tipo: type, p_datos: payload });
}

function renderStudentPortal(data) {
    if (!data?.persona) throw new Error('Tu cuenta no está vinculada a un perfil de alumno.');
    byId('studentName').textContent = data.persona.nombre_completo;
    byId('studentClasses').innerHTML = (data.matriculas || []).map(enrollment => {
        const group = enrollment.grupo || {};
        const period = enrollment.periodo || {};
        const days = (group.dias_semana || []).map(day => ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'][day]).join(', ');
        return `<tr><td>${escapeHtml(group.nombre)}</td><td>${escapeHtml(period.nombre)}</td><td>${escapeHtml(days || '—')}</td><td>${escapeHtml(group.hora_inicio || '—')}</td></tr>`;
    }).join('') || '<tr><td colspan="4" class="muted">No tienes clases matriculadas.</td></tr>';
    byId('studentAttendance').innerHTML = (data.asistencias || []).map(item =>
        `<tr><td>${formatDate(item.fecha)}</td><td>${escapeHtml(item.grupo)}</td><td>${escapeHtml(item.tema || '—')}</td><td>${escapeHtml(item.estado)}</td><td>${escapeHtml(item.observacion || '—')}</td></tr>`
    ).join('') || '<tr><td colspan="5" class="muted">Aún no hay registros de asistencia.</td></tr>';
    byId('studentGrades').innerHTML = (data.notas || []).map(item =>
        `<tr><td>${formatDate(item.fecha)}</td><td>${escapeHtml(item.grupo)}</td><td>${escapeHtml(item.periodo)}</td><td>${escapeHtml(item.actividad)}</td><td><b>${escapeHtml(item.nota)}</b></td><td>${escapeHtml(item.observacion || '—')}</td></tr>`
    ).join('') || '<tr><td colspan="6" class="muted">Aún no hay calificaciones.</td></tr>';
}

async function updatePassword(currentHash, newPassword) {
    if (newPassword.length < 12) throw new Error('La contraseña debe tener al menos 12 caracteres.');
    const newHash = await hashPassword(newPassword);
    const { error } = await db.rpc('im_cambiar_password', {
        p_usuario_id: adminSession.id,
        p_password_hash_actual: currentHash,
        p_password_hash_nueva: newHash
    });
    if (error) throw new Error(error.message);
    adminPasswordHash = newHash;
    adminSession.debe_cambiar_password = false;
    return newHash;
}

async function submitFirstLoginPassword(event) {
    event.preventDefault();
    const password = byId('firstNewPassword').value;
    if (password !== byId('firstRepeatPassword').value) {
        return showMessage('firstPasswordMessage', 'Las contraseñas no coinciden.');
    }
    try {
        await updatePassword(adminPasswordHash, password);
        byId('firstLoginPasswordForm').reset();
        await continueLogin();
    } catch (error) {
        console.error('Error actualizando la contraseña inicial:', error);
        showMessage('firstPasswordMessage', `No se pudo actualizar: ${error.message}`);
    }
}

async function submitPasswordChange(event) {
    event.preventDefault();
    const currentHash = await hashPassword(byId('currentPassword').value);
    const password = byId('newPassword').value;
    if (password !== byId('repeatPassword').value) {
        return showMessage('passwordChangeMessage', 'Las contraseñas nuevas no coinciden.');
    }
    try {
        await updatePassword(currentHash, password);
        byId('passwordChangeForm').reset();
        byId('passwordChangeSection').classList.add('hidden');
        showToast('Contraseña actualizada en todas las plataformas.');
    } catch (error) {
        console.error('Error actualizando la contraseña:', error);
        showMessage('passwordChangeMessage', `No se pudo actualizar: ${error.message}`);
    }
}

function groupById(id) {
    return churchData.grupos.find(group => group.id === id);
}

function termById(id) {
    return churchData.periodos.find(term => term.id === id);
}

function personById(id) {
    return churchData.personas.find(person => person.id === id);
}

function groupOptions(selected = '', includeInactive = false) {
    return `<option value="">Selecciona grupo</option>${churchData.grupos
        .filter(group => includeInactive || group.activo)
        .map(group => `<option value="${escapeHtml(group.id)}" ${group.id === selected ? 'selected' : ''}>${escapeHtml(group.nombre)}</option>`).join('')}`;
}

function termOptions(selected = '', includeInactive = false) {
    return `<option value="">Selecciona período</option>${churchData.periodos
        .filter(term => includeInactive || term.activo)
        .map(term => `<option value="${escapeHtml(term.id)}" ${term.id === selected ? 'selected' : ''}>${escapeHtml(term.nombre)}</option>`).join('')}`;
}

function updateSelectors() {
    const groupFields = ['personGroup', 'attendanceGroup', 'evaluationGroup'];
    const termFields = ['personTerm', 'attendanceTerm', 'evaluationTerm'];
    groupFields.forEach(id => {
        const element = byId(id);
        const selected = element.value;
        const defaultOption = id === 'personGroup' ? '<option value="">No matricular</option>' : '<option value="">Selecciona grupo</option>';
        element.innerHTML = defaultOption + churchData.grupos.filter(group => group.activo).map(group =>
            `<option value="${escapeHtml(group.id)}" ${group.id === selected ? 'selected' : ''}>${escapeHtml(group.nombre)}</option>`).join('');
    });
    termFields.forEach(id => {
        const element = byId(id);
        const selected = element.value;
        const defaultOption = id === 'personTerm' ? '<option value="">Selecciona período</option>' : '<option value="">Selecciona período</option>';
        element.innerHTML = defaultOption + churchData.periodos.filter(term => term.activo).map(term =>
            `<option value="${escapeHtml(term.id)}" ${term.id === selected ? 'selected' : ''}>${escapeHtml(term.nombre)}</option>`).join('');
    });
    const campSelected = byId('campPerson').value;
    byId('campPerson').innerHTML = '<option value="">Sin vínculo</option>' + (churchData.fuentes_jc || []).map(person => {
        const key = `${person.gestion_id}:${person.id}`;
        return `<option value="${escapeHtml(key)}" ${key === campSelected ? 'selected' : ''}>${escapeHtml(person.nombre_completo)} · C.I. ${escapeHtml(person.ci)} · ${escapeHtml(person.gestion_nombre)}</option>`;
    }).join('');
}

function renderAll() {
    const config = churchData.config || {};
    byId('brandName').textContent = config.nombre_escuela || 'Escuela de discipulado';
    byId('pageTitle').textContent = config.nombre_escuela || 'Escuela de discipulado';
    byId('churchName').value = config.nombre_escuela || 'Escuela de discipulado';
    byId('gradeMin').value = config.nota_minima ?? 0;
    byId('gradeMax').value = config.nota_maxima ?? 100;
    byId('scaleLabel').textContent = `${config.nota_minima ?? 0}–${config.nota_maxima ?? 100}`;

    updateSelectors();
    renderPeople();
    renderEvaluationOptions();
    renderGradesHistory();
    renderGroupAndTermLists();
    renderHolidayList();
    renderMetrics();
}

function renderMetrics() {
    byId('metricPeople').textContent = churchData.personas.filter(person => person.activo).length;
    byId('metricGroups').textContent = churchData.grupos.filter(group => group.activo).length;
    byId('metricMeetings').textContent = churchData.reuniones.length;
    const activeTerm = churchData.periodos.find(term => term.activo);
    byId('metricTerm').textContent = activeTerm?.nombre || 'Sin configurar';
}

function enrollmentLabels(personId) {
    const enrollments = churchData.matriculas.filter(item => item.persona_id === personId);
    return enrollments.map(enrollment => {
        const group = groupById(enrollment.grupo_id);
        const term = termById(enrollment.periodo_id);
        return `${group?.nombre || 'Grupo'} · ${term?.nombre || 'Período'}`;
    }).join(', ') || 'Sin matrícula';
}

function renderPeople() {
    const search = byId('peopleSearch').value.trim().toLocaleLowerCase();
    const people = churchData.personas.filter(person => person.nombre_completo.toLocaleLowerCase().includes(search));
    byId('peopleTable').innerHTML = people.length ? people.map(person => `
        <tr>
            <td><b>${escapeHtml(person.nombre_completo)}</b><br><span class="muted">C.I. ${escapeHtml(person.ci || '—')}</span>${person.telefono ? `<br><span class="muted">${escapeHtml(person.telefono)}</span>` : ''}</td>
            <td>${escapeHtml(enrollmentLabels(person.id))}</td>
            <td><span class="pill ${person.activo ? '' : 'inactive'}">${person.activo ? 'Activa' : 'Inactiva'}</span></td>
            <td><button class="table-action" type="button" data-edit-person="${escapeHtml(person.id)}" aria-label="Editar ${escapeHtml(person.nombre_completo)}"><i class="fa-solid fa-pen"></i></button></td>
        </tr>`).join('') : '<tr><td colspan="4" class="muted">No hay personas para mostrar.</td></tr>';
}

function resetPersonForm() {
    byId('personForm').reset();
    byId('personId').value = '';
    byId('personCi').value = '';
    byId('enableStudentAccount').checked = false;
    byId('personActive').checked = true;
    byId('personFormTitle').textContent = 'Agregar persona';
    byId('cancelPersonEdit').classList.add('hidden');
    showMessage('personMessage', '');
    updateSelectors();
}

function editPerson(personId) {
    const person = personById(personId);
    if (!person) return;
    byId('personId').value = person.id;
    byId('personCi').value = person.ci || '';
    byId('personName').value = person.nombre_completo || '';
    byId('personBirth').value = person.fecha_nacimiento || '';
    byId('personPhone').value = person.telefono || '';
    byId('campPerson').value = person.inscrito_id && person.inscrito_gestion_id
        ? `${person.inscrito_gestion_id}:${person.inscrito_id}`
        : '';
    byId('enableStudentAccount').checked = false;
    byId('personActive').checked = person.activo;
    byId('personGroup').value = '';
    byId('personTerm').value = '';
    byId('personFormTitle').textContent = 'Editar persona';
    byId('cancelPersonEdit').classList.remove('hidden');
    byId('personForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function submitPerson(event) {
    event.preventDefault();
    const groupId = byId('personGroup').value;
    const termId = byId('personTerm').value;
    if ((groupId && !termId) || (!groupId && termId)) {
        showMessage('personMessage', 'Para matricular, selecciona tanto grupo como período.');
        return;
    }
    const source = byId('campPerson').value ? byId('campPerson').value.split(':') : [];
    const payload = {
        id: byId('personId').value || null,
        ci: byId('personCi').value.trim(),
        nombre_completo: byId('personName').value.trim(),
        fecha_nacimiento: byId('personBirth').value || null,
        telefono: byId('personPhone').value.trim() || null,
        inscrito_id: source[1] || null,
        inscrito_gestion_id: source[0] || null,
        habilitar_cuenta: byId('enableStudentAccount').checked,
        activo: byId('personActive').checked,
        grupo_id: groupId || null,
        periodo_id: termId || null
    };
    try {
        const result = await saveData('persona', payload);
        await refreshData();
        resetPersonForm();
        showToast(result.cuenta_creada
            ? 'Persona guardada. Su usuario y contraseña inicial son el C.I.; deberá cambiarla al ingresar.'
            : 'Persona guardada correctamente.');
    } catch (error) {
        console.error('Error guardando persona:', error);
        showMessage('personMessage', `No se pudo guardar: ${error.message}`);
    }
}

async function submitMeeting(event) {
    event.preventDefault();
    const date = byId('meetingDate').value;
    const holiday = churchData.feriados.find(item => item.activo && item.fecha === date);
    if (holiday) {
        return showToast(`No se puede registrar una reunión: ${holiday.nombre} es feriado.`, true);
    }
    try {
        const result = await saveData('reunion', {
            grupo_id: byId('attendanceGroup').value,
            periodo_id: byId('attendanceTerm').value,
            fecha: byId('meetingDate').value,
            tema: byId('meetingTheme').value.trim()
        });
        await refreshData();
        const meeting = churchData.reuniones.find(item => item.id === result.id);
        if (!meeting) throw new Error('La reunión se guardó, pero no se pudo volver a cargar.');
        byId('meetingId').value = meeting.id;
        byId('attendanceHeading').textContent = `${groupById(meeting.grupo_id)?.nombre || 'Grupo'} · ${formatDate(meeting.fecha)}`;
        renderAttendanceList(meeting);
        byId('attendanceForm').classList.remove('hidden');
        showMessage('attendanceMessage', '');
    } catch (error) {
        console.error('Error abriendo reunión:', error);
        showToast(`No se pudo abrir la lista: ${error.message}`, true);
    }
}

function renderAttendanceList(meeting) {
    const members = churchData.matriculas
        .filter(enrollment => enrollment.grupo_id === meeting.grupo_id && enrollment.periodo_id === meeting.periodo_id)
        .map(enrollment => personById(enrollment.persona_id))
        .filter(person => person?.activo)
        .sort((a, b) => a.nombre_completo.localeCompare(b.nombre_completo, 'es'));
    const currentAttendance = new Map(churchData.asistencias.filter(item => item.reunion_id === meeting.id).map(item => [item.persona_id, item]));
    byId('attendanceTable').innerHTML = members.length ? members.map(person => {
        const attendance = currentAttendance.get(person.id);
        const options = ATTENDANCE_STATES.map(([value, label]) =>
            `<option value="${value}" ${attendance?.estado === value ? 'selected' : ''}>${label}</option>`).join('');
        return `<tr data-attendance-person="${escapeHtml(person.id)}">
            <td>${escapeHtml(person.nombre_completo)}</td>
            <td><select class="attendance-state" required><option value="">Selecciona estado</option>${options}</select></td>
            <td><input class="attendance-note" maxlength="160" value="${escapeHtml(attendance?.observacion || '')}" placeholder="Opcional"></td>
        </tr>`;
    }).join('') : '<tr><td colspan="3" class="muted">No hay personas activas matriculadas en este grupo y período.</td></tr>';
    byId('attendanceForm').querySelector('button[type="submit"]').disabled = !members.length;
}

async function submitAttendance(event) {
    event.preventDefault();
    const rows = [...byId('attendanceTable').querySelectorAll('tr[data-attendance-person]')];
    if (!rows.length) return showMessage('attendanceMessage', 'No hay matrículas para registrar.');
    if (rows.some(row => !row.querySelector('.attendance-state').value)) {
        return showMessage('attendanceMessage', 'Selecciona un estado para cada persona de la lista.');
    }
    const registros = rows.map(row => ({
        persona_id: row.dataset.attendancePerson,
        estado: row.querySelector('.attendance-state').value,
        observacion: row.querySelector('.attendance-note').value.trim() || null
    }));
    try {
        await saveData('asistencias', { reunion_id: byId('meetingId').value, registros });
        await refreshData();
        const meeting = churchData.reuniones.find(item => item.id === byId('meetingId').value);
        if (meeting) renderAttendanceList(meeting);
        showMessage('attendanceMessage', `${registros.length} registros guardados.`, true);
    } catch (error) {
        console.error('Error guardando asistencia:', error);
        showMessage('attendanceMessage', `No se pudo guardar la asistencia: ${error.message}`);
    }
}

async function submitEvaluation(event) {
    event.preventDefault();
    try {
        await saveData('evaluacion', {
            grupo_id: byId('evaluationGroup').value,
            periodo_id: byId('evaluationTerm').value,
            nombre: byId('evaluationName').value.trim(),
            fecha: byId('evaluationDate').value,
            descripcion: byId('evaluationDescription').value.trim() || null
        });
        await refreshData();
        byId('evaluationForm').reset();
        byId('evaluationDate').value = localDate();
        showToast('Actividad evaluable creada o actualizada.');
    } catch (error) {
        console.error('Error guardando actividad evaluable:', error);
        showToast(`No se pudo guardar la actividad: ${error.message}`, true);
    }
}

function renderEvaluationOptions(selectedId = byId('gradeEvaluation').value) {
    const options = churchData.evaluaciones.filter(item => item.activo).map(evaluation => {
        const group = groupById(evaluation.grupo_id);
        const term = termById(evaluation.periodo_id);
        return `<option value="${escapeHtml(evaluation.id)}" ${evaluation.id === selectedId ? 'selected' : ''}>${escapeHtml(group?.nombre || 'Grupo')} · ${escapeHtml(term?.nombre || 'Período')} · ${escapeHtml(evaluation.nombre)}</option>`;
    });
    byId('gradeEvaluation').innerHTML = '<option value="">Selecciona actividad</option>' + options.join('');
    renderGradeList();
}

function renderGradeList() {
    const evaluationId = byId('gradeEvaluation').value;
    const evaluation = churchData.evaluaciones.find(item => item.id === evaluationId);
    const list = byId('gradeList');
    if (!evaluation) {
        list.textContent = 'Selecciona una actividad para ver su grupo.';
        byId('saveGrades').classList.add('hidden');
        return;
    }
    const enrolled = churchData.matriculas
        .filter(item => item.grupo_id === evaluation.grupo_id && item.periodo_id === evaluation.periodo_id)
        .map(item => personById(item.persona_id))
        .filter(person => person?.activo)
        .sort((a, b) => a.nombre_completo.localeCompare(b.nombre_completo, 'es'));
    const gradesByPerson = new Map(churchData.notas.filter(item => item.evaluacion_id === evaluationId).map(item => [item.persona_id, item]));
    const min = escapeHtml(churchData.config.nota_minima ?? 0);
    const max = escapeHtml(churchData.config.nota_maxima ?? 100);
    list.innerHTML = enrolled.length ? enrolled.map(person => {
        const grade = gradesByPerson.get(person.id);
        return `<div class="grade-row" data-grade-person="${escapeHtml(person.id)}">
            <span>${escapeHtml(person.nombre_completo)}</span>
            <input class="grade-value" type="number" step="0.01" min="${min}" max="${max}" value="${grade ? escapeHtml(grade.nota) : ''}" placeholder="${min}–${max}" aria-label="Nota de ${escapeHtml(person.nombre_completo)}">
            <input class="grade-observation" type="text" maxlength="160" value="${escapeHtml(grade?.observacion || '')}" placeholder="Comentario opcional" aria-label="Comentario de ${escapeHtml(person.nombre_completo)}">
        </div>`;
    }).join('') : '<p class="muted">No hay personas activas matriculadas en esta actividad.</p>';
    byId('saveGrades').classList.toggle('hidden', !enrolled.length);
}

async function saveGrades() {
    const rows = [...byId('gradeList').querySelectorAll('[data-grade-person]')];
    const filledRows = rows.filter(row => row.querySelector('.grade-value').value !== '');
    if (!filledRows.length) return showMessage('gradeMessage', 'Ingresa al menos una calificación antes de guardar.');
    const min = Number(churchData.config.nota_minima);
    const max = Number(churchData.config.nota_maxima);
    const registros = [];
    for (const row of filledRows) {
        const score = Number(row.querySelector('.grade-value').value);
        if (!Number.isFinite(score) || score < min || score > max) {
            return showMessage('gradeMessage', `Las calificaciones deben estar entre ${min} y ${max}.`);
        }
        registros.push({
            persona_id: row.dataset.gradePerson,
            nota: score,
            observacion: row.querySelector('.grade-observation').value.trim() || null
        });
    }
    try {
        await saveData('notas', { evaluacion_id: byId('gradeEvaluation').value, registros });
        await refreshData();
        showMessage('gradeMessage', `${registros.length} calificaciones guardadas.`, true);
    } catch (error) {
        console.error('Error guardando calificaciones:', error);
        showMessage('gradeMessage', `No se pudieron guardar: ${error.message}`);
    }
}

function renderGradesHistory() {
    const evaluationById = new Map(churchData.evaluaciones.map(item => [item.id, item]));
    const rows = churchData.notas.map(grade => {
        const evaluation = evaluationById.get(grade.evaluacion_id);
        const person = personById(grade.persona_id);
        const group = evaluation && groupById(evaluation.grupo_id);
        const term = evaluation && termById(evaluation.periodo_id);
        return { grade, evaluation, person, group, term };
    }).filter(row => row.evaluation && row.person)
        .sort((a, b) => (b.evaluation.fecha || '').localeCompare(a.evaluation.fecha || ''));
    byId('gradesTable').innerHTML = rows.length ? rows.map(({ grade, evaluation, person, group, term }) => `
        <tr><td>${escapeHtml(person.nombre_completo)}</td><td>${escapeHtml(group?.nombre || '—')}</td>
        <td>${escapeHtml(term?.nombre || '—')}</td><td>${escapeHtml(evaluation.nombre)}</td>
        <td>${formatDate(evaluation.fecha)}</td><td><b>${escapeHtml(grade.nota)}</b>${grade.observacion ? `<br><span class="muted">${escapeHtml(grade.observacion)}</span>` : ''}</td></tr>`).join('')
        : '<tr><td colspan="6" class="muted">Aún no se registraron calificaciones.</td></tr>';
}

function renderGroupAndTermLists() {
    const weekdayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    byId('groupList').innerHTML = churchData.grupos.map(group => {
        const days = (group.dias_semana || []).map(day => weekdayNames[day]).join(', ');
        return `<span class="tag">${escapeHtml(group.nombre)}${group.nivel ? ` · ${escapeHtml(group.nivel)}` : ''}${days ? ` · ${escapeHtml(days)}` : ''}${group.hora_inicio ? ` · ${escapeHtml(group.hora_inicio)}` : ''}<button class="table-action" type="button" data-toggle-group="${escapeHtml(group.id)}" aria-label="${group.activo ? 'Desactivar' : 'Activar'} ${escapeHtml(group.nombre)}">${group.activo ? 'Desactivar' : 'Activar'}</button></span>`;
    }).join('');
    byId('termList').innerHTML = churchData.periodos.map(term =>
        `<span class="tag">${escapeHtml(term.nombre)} · ${formatDate(term.fecha_inicio)}–${formatDate(term.fecha_fin)}<button class="table-action" type="button" data-toggle-term="${escapeHtml(term.id)}" aria-label="${term.activo ? 'Desactivar' : 'Activar'} ${escapeHtml(term.nombre)}">${term.activo ? 'Desactivar' : 'Activar'}</button></span>`).join('');
}

function renderHolidayList() {
    byId('holidayList').innerHTML = (churchData.feriados || []).map(holiday =>
        `<span class="tag">${formatDate(holiday.fecha)} · ${escapeHtml(holiday.nombre)}<button class="table-action" type="button" data-toggle-holiday="${escapeHtml(holiday.id)}">${holiday.activo ? 'Desactivar' : 'Activar'}</button></span>`
    ).join('') || '<span class="muted">No hay feriados configurados.</span>';
}

async function submitConfig(event) {
    event.preventDefault();
    const min = Number(byId('gradeMin').value);
    const max = Number(byId('gradeMax').value);
    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
        return showMessage('configMessage', 'La nota máxima debe ser mayor que la nota mínima.');
    }
    try {
        await saveData('config', {
            nombre_escuela: byId('churchName').value.trim(),
            nota_minima: min,
            nota_maxima: max
        });
        await refreshData();
        showMessage('configMessage', 'Configuración guardada.', true);
    } catch (error) {
        console.error('Error guardando configuración:', error);
        showMessage('configMessage', `No se pudo guardar: ${error.message}`);
    }
}

async function submitGroup(event) {
    event.preventDefault();
    try {
        const group = await saveData('grupo', {
            nombre: byId('groupName').value.trim(),
            tipo: byId('groupType').value.trim() || 'Clase',
            nivel: byId('groupLevel').value.trim() || null,
            descripcion: byId('groupDescription').value.trim() || null,
            activo: true
        });
        const days = [...document.querySelectorAll('input[name="classWeekday"]:checked')].map(input => Number(input.value));
        const { error } = await db.rpc('ed_guardar_feriado_y_horario', {
            p_usuario_id: adminSession.id,
            p_password_hash: adminPasswordHash,
            p_tipo: 'horario_clase',
            p_datos: {
                grupo_id: group.id,
                dias_semana: days,
                hora_inicio: byId('groupStartTime').value || null
            }
        });
        if (error) throw new Error(error.message);
        byId('groupForm').reset();
        byId('groupType').value = 'Clase';
        await refreshData();
        showToast('Grupo creado.');
    } catch (error) {
        console.error('Error creando grupo:', error);
        showToast(`No se pudo crear el grupo: ${error.message}`, true);
    }
}

async function submitHoliday(event) {
    event.preventDefault();
    try {
        const { error } = await db.rpc('ed_guardar_feriado_y_horario', {
            p_usuario_id: adminSession.id,
            p_password_hash: adminPasswordHash,
            p_tipo: 'feriado',
            p_datos: {
                fecha: byId('holidayDate').value,
                nombre: byId('holidayName').value.trim(),
                activo: true
            }
        });
        if (error) throw new Error(error.message);
        byId('holidayForm').reset();
        await refreshData();
        showMessage('holidayMessage', 'Feriado guardado; no se podrán abrir reuniones en esa fecha.', true);
    } catch (error) {
        console.error('Error guardando feriado:', error);
        showMessage('holidayMessage', `No se pudo guardar: ${error.message}`);
    }
}

async function submitTerm(event) {
    event.preventDefault();
    try {
        await saveData('periodo', {
            nombre: byId('termName').value.trim(),
            fecha_inicio: byId('termStart').value,
            fecha_fin: byId('termEnd').value,
            activo: true
        });
        byId('termForm').reset();
        await refreshData();
        showToast('Período creado.');
    } catch (error) {
        console.error('Error creando período:', error);
        showToast(`No se pudo crear el período: ${error.message}`, true);
    }
}

async function toggleGroup(groupId) {
    const group = groupById(groupId);
    if (!group) return;
    try {
        await saveData('grupo', { ...group, activo: !group.activo });
        await refreshData();
        showToast(`Grupo ${group.activo ? 'desactivado' : 'activado'}.`);
    } catch (error) {
        console.error('Error actualizando grupo:', error);
        showToast(`No se pudo actualizar el grupo: ${error.message}`, true);
    }
}

async function toggleTerm(termId) {
    const term = termById(termId);
    if (!term) return;
    try {
        await saveData('periodo', { ...term, activo: !term.activo });
        await refreshData();
        showToast(`Período ${term.activo ? 'desactivado' : 'activado'}.`);
    } catch (error) {
        console.error('Error actualizando período:', error);
        showToast(`No se pudo actualizar el período: ${error.message}`, true);
    }
}

async function toggleHoliday(holidayId) {
    const holiday = churchData.feriados.find(item => item.id === holidayId);
    if (!holiday) return;
    try {
        const { error } = await db.rpc('ed_guardar_feriado', {
            p_usuario_id: adminSession.id,
            p_password_hash: adminPasswordHash,
            p_datos: { ...holiday, activo: !holiday.activo }
        });
        if (error) throw new Error(error.message);
        await refreshData();
    } catch (error) {
        console.error('Error actualizando feriado:', error);
        showToast(`No se pudo actualizar el feriado: ${error.message}`, true);
    }
}

function exportGrades() {
    const headings = ['persona', 'grupo', 'periodo', 'actividad', 'fecha', 'nota', 'observacion'];
    const values = churchData.notas.map(grade => {
        const evaluation = churchData.evaluaciones.find(item => item.id === grade.evaluacion_id);
        const person = personById(grade.persona_id);
        return [
            person?.nombre_completo || '',
            groupById(evaluation?.grupo_id)?.nombre || '',
            termById(evaluation?.periodo_id)?.nombre || '',
            evaluation?.nombre || '',
            evaluation?.fecha || '',
            grade.nota,
            grade.observacion || ''
        ];
    });
    const csv = [headings, ...values].map(row => row.map(value => {
        const text = String(value ?? '');
        return /[",\r\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    }).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'calificaciones-iglesia.csv';
    link.click();
    URL.revokeObjectURL(url);
}

async function createSchoolUser(event) {
    event.preventDefault();
    const password = byId('projectUserPassword').value;
    if (password.length < 12) {
        return showMessage('projectUserMessage', 'La contraseña debe tener al menos 12 caracteres.');
    }
    try {
        const { error } = await db.rpc('im_crear_usuario_desde_proyecto', {
            p_usuario_id: adminSession.id,
            p_password_hash: adminPasswordHash,
            p_proyecto_clave: 'escuela_discipulado',
            p_datos: {
                nombre: byId('projectUserName').value.trim(),
                usuario: byId('projectUserLogin').value.trim(),
                telefono: byId('projectUserPhone').value.trim() || null,
                password_hash: await hashPassword(password),
                rol_codigo: 'docente'
            }
        });
        if (error) throw new Error(error.message);
        byId('projectUserForm').reset();
        showMessage('projectUserMessage', 'Cuenta creada. Tiene acceso solo a Escuela de discipulado y ya aparece en Iglesia MRMPH.', true);
    } catch (error) {
        console.error('Error creando cuenta del proyecto:', error);
        showMessage('projectUserMessage', `No se pudo crear la cuenta: ${error.message}`);
    }
}

function changeTab(tabName) {
    document.querySelectorAll('.tab').forEach(tab => tab.classList.toggle('active', tab.dataset.tab === tabName));
    document.querySelectorAll('.panel').forEach(panel => panel.classList.toggle('hidden', panel.id !== `panel-${tabName}`));
}

function logout() {
    adminSession = null;
    adminPasswordHash = null;
    schoolAccess = null;
    pendingFirstLogin = false;
    churchData = {
        config: { nombre_escuela: 'Escuela de discipulado', nota_minima: 0, nota_maxima: 100 },
        personas: [], grupos: [], periodos: [], matriculas: [], reuniones: [],
        asistencias: [], evaluaciones: [], notas: [], inscritos: [], fuentes_jc: [], feriados: []
    };
    byId('appSection').classList.add('hidden');
    byId('studentSection').classList.add('hidden');
    byId('firstLoginSection').classList.add('hidden');
    byId('passwordChangeSection').classList.add('hidden');
    byId('loginSection').classList.remove('hidden');
    byId('adminName').classList.add('hidden');
    byId('logoutButton').classList.add('hidden');
    byId('openPasswordChange').classList.add('hidden');
    byId('loginForm').reset();
    showMessage('loginMessage', '');
}

byId('loginForm').addEventListener('submit', login);
byId('firstLoginPasswordForm').addEventListener('submit', submitFirstLoginPassword);
byId('passwordChangeForm').addEventListener('submit', submitPasswordChange);
byId('openPasswordChange').addEventListener('click', () => byId('passwordChangeSection').classList.remove('hidden'));
byId('cancelPasswordChange').addEventListener('click', () => byId('passwordChangeSection').classList.add('hidden'));
byId('logoutButton').addEventListener('click', logout);
byId('personForm').addEventListener('submit', submitPerson);
byId('cancelPersonEdit').addEventListener('click', resetPersonForm);
byId('peopleSearch').addEventListener('input', renderPeople);
byId('meetingForm').addEventListener('submit', submitMeeting);
byId('attendanceForm').addEventListener('submit', submitAttendance);
byId('evaluationForm').addEventListener('submit', submitEvaluation);
byId('gradeEvaluation').addEventListener('change', renderGradeList);
byId('saveGrades').addEventListener('click', saveGrades);
byId('configForm').addEventListener('submit', submitConfig);
byId('groupForm').addEventListener('submit', submitGroup);
byId('termForm').addEventListener('submit', submitTerm);
byId('holidayForm').addEventListener('submit', submitHoliday);
byId('projectUserForm').addEventListener('submit', createSchoolUser);
byId('exportGrades').addEventListener('click', exportGrades);
document.querySelectorAll('.tab').forEach(tab => tab.addEventListener('click', () => changeTab(tab.dataset.tab)));
document.querySelectorAll('[data-go]').forEach(button => button.addEventListener('click', () => changeTab(button.dataset.go)));
document.addEventListener('click', event => {
    const editButton = event.target.closest('[data-edit-person]');
    const groupButton = event.target.closest('[data-toggle-group]');
    const termButton = event.target.closest('[data-toggle-term]');
    const holidayButton = event.target.closest('[data-toggle-holiday]');
    if (editButton) editPerson(editButton.dataset.editPerson);
    if (groupButton) toggleGroup(groupButton.dataset.toggleGroup);
    if (termButton) toggleTerm(termButton.dataset.toggleTerm);
    if (holidayButton) toggleHoliday(holidayButton.dataset.toggleHoliday);
});
