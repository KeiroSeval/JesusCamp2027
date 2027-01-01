const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(
    path.join(__dirname, '../assets/js/admin.js'),
    'utf8'
);
const inscriptionConfig = fs.readFileSync(
    path.join(__dirname, '../assets/js/inscription-config.js'),
    'utf8'
);
const context = vm.createContext({
    console,
    window: { supabase: { createClient: () => ({}) } },
    document: {
        addEventListener() {},
        getElementById: () => ({ addEventListener() {} }),
        querySelectorAll: () => []
    }
});
vm.runInContext(
    `${inscriptionConfig}
${source}
globalThis.crearRegistrosAccionesDeportivas = crearRegistrosAccionesDeportivas;
globalThis.crearRegistrosResultadosDeportivos = crearRegistrosResultadosDeportivos;`,
    context
);

test('sports action reports attribute volleyball points to the scoring team', () => {
    const registros = context.crearRegistrosAccionesDeportivas(
        [
            { partido_id: 'p1', equipo: 'Alfa', nombre_jugador: 'Ana', tipo: 'saque_incorrecto', created_at: '2026-03-01T10:00:00Z', set_numero: 1 },
            { partido_id: 'p1', equipo: 'Beta', nombre_jugador: 'Beto', tipo: 'bloqueo', created_at: '2026-03-01T10:01:00Z', set_numero: 1 }
        ],
        [{ id: 'p1', actividad_id: 'a1', equipo_local: 'Alfa', equipo_visitante: 'Beta', fase: 'Final' }],
        [{ id: 'a1', nombre: 'Vóley', tipo: 'voley' }]
    );

    assert.equal(registros.length, 2);
    assert.equal(registros[0].equipo_punto, 'Beta');
    assert.equal(registros[0].puntos, 1);
    assert.equal(registros[1].equipo_punto, 'Beta');
    assert.equal(registros[1].puntos, 1);
});

test('sports result reports count wins decided by penalties', () => {
    const registros = context.crearRegistrosResultadosDeportivos(
        [{
            id: 'p2',
            actividad_id: 'a2',
            equipo_local: 'Alfa',
            equipo_visitante: 'Beta',
            estado: 'finalizado',
            fecha: '2026-03-02',
            marcador_local: 1,
            marcador_visitante: 1,
            penales_local: 4,
            penales_visitante: 3
        }],
        [{ id: 'a2', nombre: 'Fútbol', tipo: 'futbol' }]
    );

    assert.equal(registros[0].resultado, 'Victoria');
    assert.equal(registros[0].victorias, 1);
    assert.equal(registros[1].resultado, 'Derrota');
    assert.equal(registros[1].derrotas, 1);
    assert.equal(registros[0].marcador_favor, 1);
});
