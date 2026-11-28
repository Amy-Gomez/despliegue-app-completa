/**
 * Composición y arranque: configuración por entorno, Express, Socket.IO y MongoDB.
 * Evento en tiempo real: "tarea:cambio" con { accion, datos, ocurridoEn }.
 */
const http = require('node:http');
const path = require('node:path');
const express = require('express');
const cors = require('cors');
const compression = require('compression');
const { Server } = require('socket.io');
const { conectar, desconectar, repositorio, crearAlmacen } = require('./repositorio');
const { crearServicio } = require('./servicio');
const { crearRutas } = require('./rutas');
const { crearMetricas, registrarPeticiones, crearRutasSalud } = require('./observabilidad');
const { rutaNoEncontrada, manejadorErrores } = require('./errores');

/** Lee y valida el entorno. En producción falla al arrancar si falta un secreto o el origen permitido. */
const leerConfiguracion = (env = process.env) => {
  const produccion = env.NODE_ENV === 'production';
  const faltantes = ['MONGODB_URI', 'CORS_ORIGIN'].filter((v) => produccion && !env[v]);
  if (faltantes.length) throw new Error(`Faltan variables de entorno: ${faltantes.join(', ')}`);
  return {
    produccion,
    puerto: Number(env.PORT) || 3000, // Railway asigna PORT dinámicamente
    mongoUri: env.MONGODB_URI || 'mongodb://127.0.0.1:27017/api_tareas',
    dirAdjuntos: env.UPLOADS_DIR || path.join(__dirname, '..', 'uploads'),
    origenes: (env.CORS_ORIGIN || 'http://localhost:5173,http://localhost:4173').split(',').map((o) => o.trim()).filter(Boolean),
    tokenMetricas: env.METRICS_TOKEN || ''
  };
};

/** Nunca imprime credenciales: oculta usuario:contraseña de cualquier cadena mongodb://. */
const ocultarSecretos = (texto) => String(texto).replace(/(mongodb(?:\+srv)?:\/\/)[^@/\s]+@/gi, '$1***@');

const crearServidor = async ({ mongoUri, dirAdjuntos, origenes = [], tokenMetricas = '', produccion = false }) => {
  await conectar(mongoUri);

  const opcionesCors = {
    origin: origenes, // lista blanca exacta; otros orígenes no reciben cabeceras CORS
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Accept', 'If-Match', 'Authorization'],
    exposedHeaders: ['ETag', 'Location'],
    maxAge: 600
  };

  const app = express();
  const servidor = http.createServer(app);
  const io = new Server(servidor, { cors: opcionesCors });
  const metricas = crearMetricas();

  const servicio = crearServicio({
    repositorio,
    almacen: crearAlmacen(dirAdjuntos),
    notificar: (evento) => io.emit('tarea:cambio', evento)
  });

  app.disable('x-powered-by');
  app.set('etag', false); // el único ETag es la versión de la tarea
  app.set('trust proxy', 1); // detrás del proxy TLS de Railway
  app.use(registrarPeticiones(metricas));
  if (produccion) {
    app.use((req, res, next) => {
      res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      next();
    });
  }
  app.use(compression());
  app.use(cors(opcionesCors));
  app.use(express.json({ limit: '10kb' }));
  app.use(crearRutasSalud(metricas, tokenMetricas));
  app.use('/api/tareas', crearRutas(servicio));
  app.use(rutaNoEncontrada);
  app.use(manejadorErrores);

  return {
    iniciar: (puerto) => new Promise((ok) => servidor.listen(puerto, () => ok(servidor.address().port))),
    detener: async () => {
      await io.close();
      await desconectar();
    }
  };
};

if (require.main === module) {
  let servidor;
  const iniciar = async () => {
    const config = leerConfiguracion();
    servidor = await crearServidor(config);
    const puerto = await servidor.iniciar(config.puerto);
    console.log(JSON.stringify({ nivel: 'info', mensaje: `API de tareas escuchando en el puerto ${puerto}`, origenes: config.origenes }));
  };

  // Railway envía SIGTERM al reemplazar o revertir un despliegue: cierre ordenado.
  process.on('SIGTERM', async () => {
    await servidor?.detener();
    process.exit(0);
  });

  iniciar().catch((err) => {
    console.error(JSON.stringify({ nivel: 'error', mensaje: `No se pudo iniciar: ${ocultarSecretos(err.message)}` }));
    process.exit(1);
  });
}

module.exports = { crearServidor, leerConfiguracion, ocultarSecretos };
