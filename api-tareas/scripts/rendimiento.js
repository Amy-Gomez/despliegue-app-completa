/**
 * Prueba de carga simple (sin dependencias) contra la API desplegada o local.
 * Mide dos métricas: throughput (peticiones/s) y latencia p50/p95/p99, además de la tasa de error.
 *
 *   npm run rendimiento -- https://<api>.up.railway.app 500 20
 *                          (url base)                (peticiones) (concurrencia)
 */
const [base = 'http://localhost:3000', total = '500', concurrencia = '20'] = process.argv.slice(2);

const RUTAS = ['/api/tareas', '/api/tareas?estado=pendiente', '/api/tareas?prioridad=alta&buscar=a', '/health'];

const percentil = (orden, p) => orden[Math.min(orden.length - 1, Math.ceil((p / 100) * orden.length) - 1)] ?? 0;

const ejecutar = async () => {
  const n = Number(total);
  const duraciones = [];
  let errores = 0;
  let siguiente = 0;

  const trabajador = async () => {
    while (siguiente < n) {
      const ruta = RUTAS[siguiente++ % RUTAS.length];
      const inicio = performance.now();
      try {
        const res = await fetch(base + ruta);
        await res.arrayBuffer();
        if (!res.ok) errores += 1;
      } catch {
        errores += 1;
      }
      duraciones.push(performance.now() - inicio);
    }
  };

  const inicio = performance.now();
  await Promise.all(Array.from({ length: Number(concurrencia) }, trabajador));
  const segundos = (performance.now() - inicio) / 1000;
  const orden = duraciones.sort((a, b) => a - b);

  const resultado = {
    destino: base,
    peticiones: n,
    concurrencia: Number(concurrencia),
    throughputRps: +(n / segundos).toFixed(1),
    latenciaMs: { p50: +percentil(orden, 50).toFixed(1), p95: +percentil(orden, 95).toFixed(1), p99: +percentil(orden, 99).toFixed(1) },
    tasaError: +(errores / n).toFixed(4)
  };
  const { latenciaMs, ...resto } = resultado;
  console.table({ ...resto, 'p50 ms': latenciaMs.p50, 'p95 ms': latenciaMs.p95, 'p99 ms': latenciaMs.p99 });
 
  if (resultado.latenciaMs.p95 > 800 || resultado.tasaError > 0.01) {
    console.error('Umbral superado: p95 > 800 ms o tasa de error > 1 %');
    process.exit(1);
  }
};

ejecutar();
