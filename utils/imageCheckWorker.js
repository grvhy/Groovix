// Runs in its own process, started by utils/memeGuard.js only when a picture needs checking, and closed again when
// it has been idle. Keeping it apart means the picture model's memory (about 500 MB while it runs) is given back
// afterwards, and a crash in here can never take the bot down.
// In:  { id, jpeg: <base64 JPEG> }      Out: { id, scores: { Porn, Hentai, Sexy, Neutral, Drawing } } or { id, error }
let modelPromise = null;
function model() {
  if (!modelPromise) {
    modelPromise = (async () => {
      const tf = require('@tensorflow/tfjs');
      await tf.setBackend('cpu');
      await tf.ready();
      const nsfw = require('nsfwjs');
      return { tf, net: await nsfw.load() };
    })();
  }
  return modelPromise;
}
async function classify(base64) {
  const { tf, net } = await model();
  const jpeg = require('jpeg-js');
  const img = jpeg.decode(Buffer.from(base64, 'base64'), { useTArray: true, maxMemoryUsageInMB: 256 });
  const rgb = new Uint8Array(img.width * img.height * 3);
  for (let i = 0, j = 0; i < img.data.length; i += 4) { rgb[j++] = img.data[i]; rgb[j++] = img.data[i + 1]; rgb[j++] = img.data[i + 2]; }
  const tensor = tf.tensor3d(rgb, [img.height, img.width, 3], 'int32');
  try {
    const out = await net.classify(tensor);
    return Object.fromEntries(out.map(p => [p.className, p.probability]));
  } finally { tensor.dispose(); }
}
process.on('message', async (job) => {
  if (!job || !job.id) return;
  if (job.warm) { try { await model(); process.send({ id: job.id, ready: true }); } catch (error) { process.send({ id: job.id, error: String(error.message || error) }); } return; }
  try { process.send({ id: job.id, scores: await classify(job.jpeg) }); }
  catch (error) { process.send({ id: job.id, error: String(error.message || error) }); }
});
process.on('disconnect', () => process.exit(0));
