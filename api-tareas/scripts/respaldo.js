/**
 * Respaldo y restauración lógica de la base (Extended JSON: conserva ObjectId y fechas).
 * Complementa los snapshots de Atlas y no requiere instalar mongodump.
 *
 *   npm run respaldo                         -> backups/AAAA-MM-DDTHH-MM-SS.json
 *   npm run restaurar -- backups/archivo.json -> reemplaza las colecciones con el respaldo
 *
 * Lee MONGODB_URI del entorno
 */
const fs = require('node:fs/promises');
const path = require('node:path');
const mongoose = require('mongoose');

const { EJSON } = mongoose.mongo.BSON;
const DIRECTORIO = path.join(__dirname, '..', 'backups');

const conBaseDeDatos = async (tarea) => {
  if (!process.env.MONGODB_URI) throw new Error('Define MONGODB_URI en el entorno');
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  try { return await tarea(mongoose.connection.db); } finally { await mongoose.disconnect(); }
};

const respaldar = () => conBaseDeDatos(async (db) => {
  const colecciones = await db.listCollections({}, { nameOnly: true }).toArray();
  const contenido = {};
  for (const { name } of colecciones) contenido[name] = await db.collection(name).find().toArray();

  await fs.mkdir(DIRECTORIO, { recursive: true });
  const archivo = path.join(DIRECTORIO, `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`);
  await fs.writeFile(archivo, EJSON.stringify(contenido, null, 0, { relaxed: false }), { mode: 0o600 });
  console.log(`Respaldo creado: ${archivo} (${Object.entries(contenido).map(([c, d]) => `${c}: ${d.length}`).join(', ')})`);
});

const restaurar = (archivo) => conBaseDeDatos(async (db) => {
  if (!archivo) throw new Error('Indica el archivo: npm run restaurar -- backups/<archivo>.json');
  const contenido = EJSON.parse(await fs.readFile(archivo, 'utf8'), { relaxed: false });
  for (const [nombre, documentos] of Object.entries(contenido)) {
    await db.collection(nombre).deleteMany({});
    if (documentos.length) await db.collection(nombre).insertMany(documentos);
    console.log(`Restaurada ${nombre}: ${documentos.length} documentos`);
  }
});

const [accion, archivo] = process.argv.slice(2);
const acciones = { respaldar, restaurar };

(acciones[accion] ?? (() => Promise.reject(new Error('Uso: respaldo.js respaldar | restaurar <archivo>'))))(archivo)
  .catch((err) => {
    console.error(err.message.replace(/(mongodb(?:\+srv)?:\/\/)[^@/\s]+@/gi, '$1***@'));
    process.exit(1);
  });
