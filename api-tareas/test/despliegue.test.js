/** Pruebas sin base de datos: configuración de producción, secretos y métricas. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { leerConfiguracion, ocultarSecretos } = require('../src/server');
const { crearMetricas } = require('../src/observabilidad');

test('producción exige MONGODB_URI y CORS_ORIGIN (sin valores por defecto inseguros)', () => {
  assert.throws(() => leerConfiguracion({ NODE_ENV: 'production' }), /MONGODB_URI, CORS_ORIGIN/);
  const c = leerConfiguracion({
    NODE_ENV: 'production', PORT: '8080', MONGODB_URI: 'mongodb+srv://u:p@x.mongodb.net/db',
    CORS_ORIGIN: 'https://a.netlify.app, https://b.netlify.app'
  });
  assert.equal(c.puerto, 8080);
  assert.deepEqual(c.origenes, ['https://a.netlify.app', 'https://b.netlify.app']);
});

test('los mensajes de error no exponen la cadena de conexión', () => {
  const msg = ocultarSecretos('fallo en mongodb+srv://app_tareas:Cl4ve$ecreta@cluster0.abc.mongodb.net/api_tareas');
  assert.ok(!msg.includes('Cl4ve$ecreta'));
  assert.match(msg, /mongodb\+srv:\/\/\*\*\*@cluster0/);
});

test('métricas: cuenta peticiones, errores 5xx y percentiles de latencia', () => {
  const m = crearMetricas();
  [10, 20, 30, 40, 100].forEach((ms, i) => m.registrar(ms, i === 4 ? 500 : 200));
  const r = m.resumen();
  assert.equal(r.peticiones, 5);
  assert.equal(r.errores5xx, 1);
  assert.equal(r.latenciaMs.p50, 30);
  assert.equal(r.latenciaMs.p95, 100);
});
