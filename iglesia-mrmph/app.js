const SUPABASE_URL = 'https://bpwsdgkafjnsgfilbfgg.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImJwd3NkZ2thZmpuc2dmaWxiZmdnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTIxODM1NzUsImV4cCI6MjEwNzc1OTU3NX0.rnSg8vNFpAuwNfECYwfyynERKwv3CJ7CGZRhAKbyDDM';
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let centralUser = null;
let centralPasswordHash = null;
let panelData = { proyectos: [], usuarios: [], roles_jc: [] };
let toastTimer;

const byId = id => document.getElementById(id);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character]);

async function hashPassword(value) {
    const bytes = new TextEncoder().encode(value);
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

function showMessage(id, message, success = false) {
    const element = byId(id);
    element.textContent = message;
    element.classList.toggle('success', success);
}

function showToast(message, error = false) {
    const element = byId('toast');
    element.textContent = message;
    element.classList.toggle('error', error);
    element.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => element.classList.remove('visible'), 3500);
}

async function centralRpc(name, args = {}) {
    const { data, error } = await db.rpc(name, {
        p_usuario_id: centralUser.id,
        p_password_hash: centralPasswordHash,
        ...args
    });
    if (error) throw new Error(error.message || 'No se pudo completar la operación.');
    return data;
}

async function login(event) {
    event.preventDefault();
    showMessage('loginMessage', 'Validando credenciales...');
    const passwordHash = await hashPassword(byId('loginPassword').value);
    const { data, error } = await db.rpc('im_login', {
        p_usuario: byId('loginUser').value.trim(),
        p_password_hash: passwordHash
    });
    if (error) {
        console.error('Error iniciando sesión en Iglesia MRMPH:', error);
        showMessage(
            'loginMessage',
            error.message === 'Usuario o contraseña incorrectos.'
                ? 'Usuario o contraseña incorrectos.'
                : 'No se pudo validar el acceso. Revisa tu conexión e inténtalo nuevamente.'
        );
        return;
    }
    if (!data?.central_admin) {
        showMessage('loginMessage', 'Esta cuenta no tiene administración central en Iglesia MRMPH.');
        return;
    }

    centralUser = data;
    centralPasswordHash = passwordHash;
    byId('adminName').textContent = data.nombre;
    byId('adminName').classList.remove('hidden');
    byId('logoutButton').classList.remove('hidden');
    byId('loginSection').classList.add('hidden');
    byId('loginPassword').value = '';
    if (data.debe_cambiar_password) {
        byId('firstLoginSection').classList.remove('hidden');
        return;
    }
    await openDashboard();
}

async function openDashboard() {
    byId('firstLoginSection').classList.add('hidden');
    byId('passwordChangeSection').classList.add('hidden');
    byId('openPasswordChange').classList.remove('hidden');
    byId('dashboard').classList.remove('hidden');
    try {
        await refreshPanel();
    } catch (loadError) {
        console.error('Error cargando el panel central:', loadError);
        byId('connectionState').innerHTML = '<span class="offline-dot"></span> Error de conexión';
        showToast(`No se pudo cargar Iglesia MRMPH: ${loadError.message}`, true);
    }
}

async function submitFirstLoginPassword(event) {
    event.preventDefault();
    const newPassword = byId('firstNewPassword').value;
    if (newPassword !== byId('firstRepeatPassword').value) {
        return showMessage('firstPasswordMessage', 'Las contraseñas no coinciden.');
    }
    try {
        await updatePassword(centralPasswordHash, newPassword);
        centralUser.debe_cambiar_password = false;
        byId('firstLoginForm').reset();
        await openDashboard();
    } catch (error) {
        console.error('Error actualizando la contraseña inicial:', error);
        showMessage('firstPasswordMessage', `No se pudo actualizar: ${error.message}`);
    }
}

async function updatePassword(currentHash, newPassword) {
    if (newPassword.length < 12 || newPassword.length > 128) {
        throw new Error('La contraseña debe tener entre 12 y 128 caracteres.');
    }
    const { error } = await db.rpc('im_cambiar_password', {
        p_usuario_id: centralUser.id,
        p_password_hash_actual: currentHash,
        p_password_hash_nueva: await hashPassword(newPassword)
    });
    if (error) throw new Error(error.message);
    centralPasswordHash = await hashPassword(newPassword);
}

async function submitPasswordChange(event) {
    event.preventDefault();
    if (byId('newPassword').value !== byId('repeatPassword').value) {
        return showMessage('passwordChangeMessage', 'Las contraseñas nuevas no coinciden.');
    }
    try {
        await updatePassword(await hashPassword(byId('currentPassword').value), byId('newPassword').value);
        byId('passwordChangeForm').reset();
        byId('passwordChangeSection').classList.add('hidden');
        byId('dashboard').classList.remove('hidden');
        showToast('Contraseña actualizada en todas las plataformas.');
    } catch (error) {
        console.error('Error actualizando la contraseña:', error);
        showMessage('passwordChangeMessage', `No se pudo actualizar: ${error.message}`);
    }
}

async function refreshPanel() {
    const data = await centralRpc('im_cargar_central');
    if (!Array.isArray(data?.proyectos) || !Array.isArray(data?.usuarios)) {
        throw new Error('La base de datos devolvió un formato inesperado.');
    }
    panelData = data;
    renderProjects();
    renderAccessEditor();
    renderUsers();
}

function projectUrl(value) {
    try {
        const url = new URL(value, window.location.href);
        if (url.protocol === 'https:' || url.origin === window.location.origin) return url.href;
    } catch (error) {
        console.warn('Se omitió una URL de proyecto no válida:', value, error);
    }
    return '';
}

function renderProjects() {
    byId('projectsGrid').innerHTML = panelData.proyectos.length ? panelData.proyectos.map(project => {
        const href = projectUrl(project.ruta_url);
        return `<article class="project-card">
            <div class="project-card-header"><span class="project-icon"><i class="fa-solid fa-cubes-stacked"></i></span>
                <span class="status-pill ${project.activo ? '' : 'inactive'}">${project.activo ? 'Activo' : 'Inactivo'}</span></div>
            <h3>${escapeHtml(project.nombre)}</h3>
            <p>${escapeHtml(project.descripcion || 'Proyecto asociado a Iglesia MRMPH.')}</p>
            ${href && project.activo ? `<a class="project-open" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">Abrir proyecto <i class="fa-solid fa-arrow-up-right-from-square"></i></a>` : '<span class="muted">Sin enlace activo</span>'}
        </article>`;
    }).join('') : '<p class="muted">Aún no hay proyectos registrados.</p>';
}

function roleOptions(project, selected = '') {
    if (project.clave === 'jc2027') {
        const roles = panelData.roles_jc.map(role =>
            `<option value="${escapeHtml(role.id)}" ${role.id === selected ? 'selected' : ''}>${escapeHtml(role.nombre)}</option>`).join('');
        return `<option value="" disabled ${selected ? '' : 'selected'}>Selecciona el tipo de acceso</option>
            <option value="__campamentista__" ${selected === '__campamentista__' ? 'selected' : ''}>Campamentista</option>
            <option value="__superadmin__" ${selected === '__superadmin__' ? 'selected' : ''}>SuperAdmin · acceso total</option>${roles}`;
    }
    const standardRoles = [
        ['alumno', 'Alumno'],
        ['admin', 'Administrador del proyecto'],
        ['docente', 'Docente / operador'],
        ['coordinador', 'Coordinador']
    ];
    return standardRoles.map(([value, name]) =>
        `<option value="${value}" ${selected === value ? 'selected' : ''}>${name}</option>`).join('');
}

function renderAccessEditor(accesses = []) {
    const accessByProject = new Map(accesses.map(access => [access.proyecto_clave, access]));
    byId('accessEditor').innerHTML = panelData.proyectos.filter(project => project.activo).map(project => {
        const existing = accessByProject.get(project.clave);
        return `<div class="access-row">
            <label><input class="project-access" type="checkbox" value="${escapeHtml(project.clave)}" ${existing ? 'checked' : ''}>
                <span>${escapeHtml(project.nombre)}</span></label>
            <select class="project-role" data-project-role="${escapeHtml(project.clave)}" ${existing ? '' : 'disabled'}>
                ${roleOptions(project, existing
                    ? (project.clave === 'jc2027'
                        ? existing.rol_codigo === 'campamentista'
                            ? '__campamentista__'
                            : existing.rol_local_id || '__superadmin__'
                        : existing.rol_codigo)
                    : '')}
            </select>
        </div>`;
    }).join('') || '<p class="muted">Registra primero un proyecto.</p>';
}

function renderUsers() {
    const term = byId('userSearch').value.trim().toLocaleLowerCase();
    const users = panelData.usuarios.filter(user =>
        `${user.nombre} ${user.usuario}`.toLocaleLowerCase().includes(term));
    byId('userCount').textContent = users.length;
    byId('usersTable').innerHTML = users.length ? users.map(user => {
        const accessNames = user.accesos.map(access => {
            const project = panelData.proyectos.find(item => item.clave === access.proyecto_clave);
            return project ? `<span class="access-pill">${escapeHtml(project.nombre)}</span>` : '';
        }).join('');
        return `<tr>
            <td><b>${escapeHtml(user.nombre)}</b>${user.central_admin ? '<br><span class="access-pill central">Gestión central</span>' : ''}${user.debe_cambiar_password ? '<br><span class="access-pill">Debe cambiar contraseña</span>' : ''}</td>
            <td>${escapeHtml(user.usuario)}</td>
            <td><div class="access-pills">${accessNames || '<span class="muted">Sin acceso asignado</span>'}</div></td>
            <td><span class="status-pill ${user.activo ? '' : 'inactive'}">${user.activo ? 'Activa' : 'Inactiva'}</span></td>
            <td><button class="table-action" type="button" data-edit-user="${escapeHtml(user.id)}" aria-label="Editar ${escapeHtml(user.nombre)}"><i class="fa-solid fa-pen"></i></button></td>
        </tr>`;
    }).join('') : '<tr><td colspan="5" class="muted">No hay cuentas que coincidan.</td></tr>';
}

function resetUserForm() {
    byId('userForm').reset();
    byId('userId').value = '';
    byId('userActive').checked = true;
    byId('userPassword').required = false;
    byId('userFormTitle').textContent = 'Nueva cuenta';
    byId('passwordHelp').textContent = 'Mínimo 12 caracteres para cuentas administrativas. Las cuentas de alumno/campamentista usarán el C.I. como contraseña inicial.';
    renderAccessEditor();
    showMessage('userMessage', '');
    byId('userForm').classList.remove('hidden');
}

function editUser(userId) {
    const user = panelData.usuarios.find(item => item.id === userId);
    if (!user) return;
    byId('userId').value = user.id;
    byId('userName').value = user.nombre;
    byId('userLogin').value = user.usuario;
    byId('userPhone').value = user.telefono || '';
    byId('userPassword').value = '';
    byId('userPassword').required = false;
    byId('passwordHelp').textContent = 'Déjalo vacío para conservar la contraseña actual.';
    byId('userCentralAdmin').checked = user.central_admin;
    byId('userActive').checked = user.activo;
    byId('userFormTitle').textContent = 'Editar cuenta';
    renderAccessEditor(user.accesos);
    byId('userForm').classList.remove('hidden');
    byId('userForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function saveUser(event) {
    event.preventDefault();
    const password = byId('userPassword').value;
    const selectedProjects = [...byId('accessEditor').querySelectorAll('.project-access:checked')];
    if (selectedProjects.some(checkbox => checkbox.value === 'jc2027' &&
        !byId('accessEditor').querySelector(`[data-project-role="${CSS.escape(checkbox.value)}"]`).value)) {
        return showMessage('userMessage', 'Selecciona el rol que tendrá este administrador en JC2027.');
    }
    const accesses = selectedProjects.map(checkbox => {
        const role = byId('accessEditor').querySelector(`[data-project-role="${CSS.escape(checkbox.value)}"]`);
        const isJC = checkbox.value === 'jc2027';
        return {
            proyecto_clave: checkbox.value,
            rol_codigo: isJC
                ? (role.value === '__campamentista__' ? 'campamentista' : role.value === '__superadmin__' ? 'superadmin' : 'admin')
                : role.value,
            rol_local_id: isJC && !['__campamentista__', '__superadmin__'].includes(role.value) ? role.value : null
        };
    });
    const onlyStudentAccess = accesses.length > 0 &&
        accesses.every(access => (access.proyecto_clave === 'jc2027' && access.rol_codigo === 'campamentista') ||
            (access.proyecto_clave === 'escuela_discipulado' && access.rol_codigo === 'alumno'));
    if (password && (password.length < 12 || password.length > 128)) {
        return showMessage('userMessage', 'La contraseña debe tener entre 12 y 128 caracteres.');
    }
    if (!byId('userId').value && !password && (!onlyStudentAccess || byId('userCentralAdmin').checked)) {
        return showMessage('userMessage', 'Define una contraseña de al menos 12 caracteres para esta cuenta administrativa.');
    }
    if (selectedProjects.some(checkbox => checkbox.value === 'jc2027' &&
        byId('accessEditor').querySelector(`[data-project-role="${CSS.escape(checkbox.value)}"]`).value !== '__campamentista__') &&
        !byId('userPhone').value.trim()) {
        return showMessage('userMessage', 'El teléfono es requerido para conceder acceso a JC2027.');
    }
    try {
        const payload = {
            id: byId('userId').value || null,
            nombre: byId('userName').value.trim(),
            usuario: byId('userLogin').value.trim(),
            telefono: byId('userPhone').value.trim() || null,
            password_hash: password ? await hashPassword(password) : null,
            central_admin: byId('userCentralAdmin').checked,
            activo: byId('userActive').checked,
            accesos: accesses
        };
        await centralRpc('im_guardar_usuario_central', { p_datos: payload });
        await refreshPanel();
        byId('userForm').classList.add('hidden');
        showToast('Cuenta y accesos sincronizados.');
    } catch (error) {
        console.error('Error guardando cuenta central:', error);
        showMessage('userMessage', `No se pudo guardar la cuenta: ${error.message}`);
    }
}

async function saveProject(event) {
    event.preventDefault();
    try {
        await centralRpc('im_guardar_proyecto', {
            p_datos: {
                clave: byId('projectKey').value.trim(),
                nombre: byId('projectName').value.trim(),
                ruta_url: byId('projectUrl').value.trim(),
                descripcion: byId('projectDescription').value.trim() || null
            }
        });
        byId('projectForm').reset();
        await refreshPanel();
        showMessage('projectMessage', 'Proyecto agregado al catálogo.', true);
    } catch (error) {
        console.error('Error registrando proyecto:', error);
        showMessage('projectMessage', `No se pudo registrar: ${error.message}`);
    }
}

function logout() {
    centralUser = null;
    centralPasswordHash = null;
    panelData = { proyectos: [], usuarios: [], roles_jc: [] };
    byId('dashboard').classList.add('hidden');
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
byId('firstLoginForm').addEventListener('submit', submitFirstLoginPassword);
byId('passwordChangeForm').addEventListener('submit', submitPasswordChange);
byId('openPasswordChange').addEventListener('click', () => {
    byId('dashboard').classList.add('hidden');
    byId('passwordChangeSection').classList.remove('hidden');
});
byId('cancelPasswordChange').addEventListener('click', () => {
    byId('passwordChangeForm').reset();
    byId('passwordChangeSection').classList.add('hidden');
    byId('dashboard').classList.remove('hidden');
});
byId('logoutButton').addEventListener('click', logout);
byId('newUserButton').addEventListener('click', resetUserForm);
byId('cancelUserButton').addEventListener('click', () => byId('userForm').classList.add('hidden'));
byId('userForm').addEventListener('submit', saveUser);
byId('projectForm').addEventListener('submit', saveProject);
byId('userSearch').addEventListener('input', renderUsers);
byId('accessEditor').addEventListener('change', event => {
    if (!event.target.matches('.project-access')) return;
    const role = byId('accessEditor').querySelector(`[data-project-role="${CSS.escape(event.target.value)}"]`);
    role.disabled = !event.target.checked;
});
document.addEventListener('click', event => {
    const button = event.target.closest('[data-edit-user]');
    if (button) editUser(button.dataset.editUser);
});
