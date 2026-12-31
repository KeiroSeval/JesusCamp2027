const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(
    path.join(__dirname, '../assets/js/competitions.js'),
    'utf8'
);
const context = vm.createContext({ console });
vm.runInContext(
    `${source}\nglobalThis.calcularResultadoDesdeEventos = calcularResultadoDesdeEventos;`,
    context
);
const calcularResultado = context.calcularResultadoDesdeEventos;

test('sums football goals and ignores non-scoring events', () => {
    const resultado = calcularResultado(
        { tipo: 'futbol' },
        { id: 'partido-1', equipo_local: 'Alfa', equipo_visitante: 'Beta' },
        [
            { partido_id: 'partido-1', equipo: 'Alfa', tipo: 'gol' },
            { partido_id: 'partido-1', equipo: 'Alfa', tipo: 'gol' },
            { partido_id: 'partido-1', equipo: 'Beta', tipo: 'gol' },
            { partido_id: 'partido-1', equipo: 'Beta', tipo: 'amarilla' }
        ]
    );

    assert.equal(resultado.marcador_local, 2);
    assert.equal(resultado.marcador_visitante, 1);
    assert.throws(() => calcularResultado(
        { tipo: 'futbol' },
        { id: 'partido-1', equipo_local: 'Alfa', equipo_visitante: 'Beta' },
        [{ partido_id: 'partido-1', equipo: 'Gamma', tipo: 'gol' }]
    ), /equipo que no pertenece al partido/);
});

test('calculates volleyball sets and awards an incorrect serve to the opponent', () => {
    const eventos = [];
    const agregar = (set_numero, equipo, tipo, cantidad = 1) => {
        for (let index = 0; index < cantidad; index++) {
            eventos.push({ partido_id: 'partido-2', set_numero, equipo, tipo });
        }
    };
    agregar(1, 'Alfa', 'punto', 2);
    agregar(1, 'Alfa', 'saque');
    agregar(1, 'Beta', 'punto');
    agregar(2, 'Beta', 'punto', 2);
    agregar(2, 'Beta', 'bloqueo');
    agregar(2, 'Alfa', 'punto');
    agregar(3, 'Alfa', 'punto');
    agregar(3, 'Beta', 'saque_incorrecto');

    const resultado = calcularResultado(
        {
            tipo: 'voley',
            deporte_config: { sets_para_ganar: 2, puntos_set: 3, puntos_set_final: 2 }
        },
        { id: 'partido-2', equipo_local: 'Alfa', equipo_visitante: 'Beta' },
        eventos
    );

    assert.equal(resultado.marcador_local, 2);
    assert.equal(resultado.marcador_visitante, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(resultado.sets)), [
        { local: 3, visitante: 1 },
        { local: 1, visitante: 3 },
        { local: 2, visitante: 0 }
    ]);
});

test('rejects incomplete volleyball sets and points after a winner is decided', () => {
    const actividad = {
        tipo: 'voley',
        deporte_config: { sets_para_ganar: 2, puntos_set: 3, puntos_set_final: 2 }
    };
    const partido = { id: 'partido-3', equipo_local: 'Alfa', equipo_visitante: 'Beta' };

    assert.throws(() => calcularResultado(actividad, partido, [
        { partido_id: 'partido-3', set_numero: 1, equipo: 'Alfa', tipo: 'punto' }
    ]), /set 1 aún no tiene un ganador válido/);
    assert.throws(() => calcularResultado(actividad, partido, [
        ...Array.from({ length: 3 }, () => ({ partido_id: 'partido-3', set_numero: 1, equipo: 'Alfa', tipo: 'punto' })),
        ...Array.from({ length: 3 }, () => ({ partido_id: 'partido-3', set_numero: 2, equipo: 'Alfa', tipo: 'punto' })),
        { partido_id: 'partido-3', set_numero: 3, equipo: 'Alfa', tipo: 'punto' }
    ]), /después de que el partido ya tenía un ganador/);
});
