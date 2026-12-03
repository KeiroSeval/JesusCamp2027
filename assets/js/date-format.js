const FECHA_HUSO_HORARIO = 'America/La_Paz';

function fechaValida(anio, mes, dia) {
    if (!Number.isInteger(anio) || !Number.isInteger(mes) || !Number.isInteger(dia)) return false;
    const fecha = new Date(anio, mes - 1, dia);
    return fecha.getFullYear() === anio && fecha.getMonth() === mes - 1 && fecha.getDate() === dia;
}

function formatearFechaDDMMYYYY(valor) {
    if (!valor) return '-';

    if (valor instanceof Date) {
        if (Number.isNaN(valor.getTime())) return '-';
    } else {
        const texto = String(valor).trim();
        const fechaISO = texto.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (fechaISO) {
            const [, anio, mes, dia] = fechaISO;
            return fechaValida(Number(anio), Number(mes), Number(dia)) ? `${dia}/${mes}/${anio}` : '-';
        }
        const fechaLocal = texto.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        if (fechaLocal) {
            const [, dia, mes, anio] = fechaLocal;
            return fechaValida(Number(anio), Number(mes), Number(dia)) ? `${dia}/${mes}/${anio}` : '-';
        }
        valor = texto;
    }

    const fecha = valor instanceof Date ? valor : new Date(valor);
    if (Number.isNaN(fecha.getTime())) return '-';
    const partes = new Intl.DateTimeFormat('es-BO', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        timeZone: FECHA_HUSO_HORARIO
    }).formatToParts(fecha);
    const parte = tipo => partes.find(item => item.type === tipo)?.value || '';
    return `${parte('day')}/${parte('month')}/${parte('year')}`;
}

function convertirFechaDDMMYYYYaISO(valor) {
    const texto = String(valor || '').trim();
    const fechaLocal = texto.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (fechaLocal) {
        const [, dia, mes, anio] = fechaLocal;
        if (!fechaValida(Number(anio), Number(mes), Number(dia))) return null;
        return `${anio}-${mes}-${dia}`;
    }

    const fechaISO = texto.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (fechaISO) {
        const [, anio, mes, dia] = fechaISO;
        return fechaValida(Number(anio), Number(mes), Number(dia)) ? texto : null;
    }
    return null;
}

function formatearFechaHora24(valor) {
    if (!valor) return '-';
    const texto = String(valor).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) return formatearFechaDDMMYYYY(texto);

    const fecha = valor instanceof Date ? valor : new Date(valor);
    if (Number.isNaN(fecha.getTime())) return '-';
    const partes = new Intl.DateTimeFormat('es-BO', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        timeZone: FECHA_HUSO_HORARIO
    }).formatToParts(fecha);
    const parte = tipo => partes.find(item => item.type === tipo)?.value || '';
    return `${parte('day')}/${parte('month')}/${parte('year')} ${parte('hour')}:${parte('minute')}`;
}

function formatearHora24(valor) {
    const texto = String(valor || '').trim();
    const coincidencia = texto.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (!coincidencia) return '';
    const hora = Number(coincidencia[1]);
    const minuto = Number(coincidencia[2]);
    return hora <= 23 && minuto <= 59
        ? `${String(hora).padStart(2, '0')}:${String(minuto).padStart(2, '0')}`
        : '';
}

function aplicarMascaraFechaDDMMYYYY(input) {
    const digitos = input.value.replace(/\D/g, '').slice(0, 8);
    input.value = digitos.length > 4
        ? `${digitos.slice(0, 2)}/${digitos.slice(2, 4)}/${digitos.slice(4)}`
        : digitos.length > 2
            ? `${digitos.slice(0, 2)}/${digitos.slice(2)}`
            : digitos;
}

function aplicarMascaraHora24(input) {
    const digitos = input.value.replace(/\D/g, '').slice(0, 4);
    input.value = digitos.length > 2 ? `${digitos.slice(0, 2)}:${digitos.slice(2)}` : digitos;
}
