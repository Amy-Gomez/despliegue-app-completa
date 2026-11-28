/**
 * Observabilidad: logs estructurados (JSON por línea, los recoge Railway desde stdout),
 * métricas de rendimiento en memoria y health check.
 */
const { timingSafeEqual } = require('node:crypto');
const { Router } = require('express');
const { estadoConexion } = require('./repositorio');

const MUESTRAS = 1000; // ventana deslizante para percentiles

const crearMetricas = () => {
  const duraciones = [];
  const datos = { peticiones: 0, errores5xx: 0, inicio: Date.now() };

  const registrar = (ms, estado) => {
    datos.peticiones += 1;
    if (estado >= 500) datos.errores5xx += 1;
    duraciones.push(ms);
    if (duraciones.length > MUESTRAS) duraciones.shift();
  };

  const percentil = (p) => {
    if (!duraciones.length) return 0;
    const orden = [...duraciones].sort((a, b) => a - b);
    return orden[Math.min(orden.length - 1, Math.ceil((p / 100) * orden.length) - 1)];
  };

  const resumen = () => ({
    peticiones: datos.peticiones,
    errores5xx: datos.errores5xx,
    tasaError: datos.peticiones ? +(datos.errores5xx / datos.peticiones).toFixed(4) : 0,
    latenciaMs: { p50: percentil(50), p95: percentil(95), p99: percentil(99) },
    memoriaMB: +(process.memoryUsage().rss / 1024 / 1024).toFixed(1),
    activoSegundos: Math.round((Date.now() - datos.inicio) / 1000)
  });

  return { registrar, resumen };
};

/** Un log JSON por petición. No registra cuerpos, query strings ni cabeceras (pueden llevar datos o secretos). */
const registrarPeticiones = (metricas) => (req, res, next) => {
  const inicio = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = +(Number(process.hrtime.bigint() - inicio) / 1e6).toFixed(1);
    metricas.registrar(ms, res.statusCode);
    console.log(JSON.stringify({
      nivel: res.statusCode >= 500 ? 'error' : 'info',
      fecha: new Date().toISOString(),
      metodo: req.method,
      ruta: req.originalUrl.split('?')[0],
      estado: res.statusCode,
      ms
    }));
  });
  next();
};

/** Comparación en tiempo constante para no filtrar el token por diferencias de tiempo. */
const tokenValido = (recibido = '', esperado) => {
  const a = Buffer.from(recibido);
  const b = Buffer.from(`Bearer ${esperado}`);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** /health (público, lo usa Railway) y /metrics (protegido con token si METRICS_TOKEN existe). */
const crearRutasSalud = (metricas, tokenMetricas) => {
  const r = Router();

  r.get('/health', (req, res) => {
    const bd = estadoConexion();
    res.status(bd === 'conectada' ? 200 : 503).json({ estado: bd === 'conectada' ? 'ok' : 'degradado', bd });
  });

  r.get('/metrics', (req, res) => {
    if (tokenMetricas && !tokenValido(req.get('Authorization'), tokenMetricas)) {
      return res.status(401).json({ error: { codigo: 'NO_AUTORIZADO', mensaje: 'Token de métricas inválido', detalles: [] } });
    }
    res.json({ ...metricas.resumen(), bd: estadoConexion() });
  });

  return r;
};

module.exports = { crearMetricas, registrarPeticiones, crearRutasSalud };
