// Local synthetic media only. No environment credentials or external calls.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { resolve, join } = require('node:path');
const Module = require('node:module'),
  original = Module._resolveFilename;
Module._resolveFilename = function (name, ...args) {
  return original.call(
    this,
    name.startsWith('src/') ? resolve('dist', name) : name,
    ...args,
  );
};
const { MediaProcess } = require(
  resolve('dist/src/video-render/media-process'),
);
const { inspectOutputQuality } = require(
  resolve('dist/src/short-creation/execution/execution-quality'),
);
const { fixturePlan } = require(
  resolve('dist/src/short-creation/planning/planning.fixtures'),
);
const ffmpeg = require('ffmpeg-static'),
  processMedia = new MediaProcess();
(async () => {
  const dir = await fs.mkdtemp('/tmp/trends-quality-');
  const cases = [
    [
      'dark',
      'color=c=black:s=270x480:r=30:d=4',
      'sine=frequency=440:duration=4',
      true,
      false,
    ],
    [
      'silence',
      'testsrc2=s=270x480:r=30:d=4',
      'anullsrc=r=48000:cl=stereo',
      false,
      true,
    ],
    [
      'normal',
      'testsrc2=s=270x480:r=30:d=4',
      'sine=frequency=440:duration=4',
      false,
      false,
    ],
  ];
  for (const [name, video, audio, dark, silent] of cases) {
    const path = join(dir, name + '.mp4');
    await processMedia.run(
      ffmpeg,
      [
        '-v',
        'error',
        '-nostdin',
        '-threads',
        '1',
        '-filter_threads',
        '1',
        '-f',
        'lavfi',
        '-i',
        video,
        '-f',
        'lavfi',
        '-i',
        audio,
        '-t',
        '4',
        '-c:v',
        'libx264',
        '-threads',
        '1',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-ar',
        '48000',
        '-ac',
        '2',
        path,
      ],
      30000,
    );
    const result = await inspectOutputQuality(
      processMedia,
      { ffmpegPath: ffmpeg },
      path,
      4,
      true,
      fixturePlan(),
      new AbortController().signal,
    );
    assert.equal(result.black.length > 0, dark, JSON.stringify(result));
    assert.equal(result.silence.length > 0, silent, JSON.stringify(result));
    await fs.writeFile(
      join(dir, name + '.json'),
      JSON.stringify(result, null, 2),
    );
  }
  console.log(JSON.stringify({ passed: 3, artifacts: dir, paidCalls: 0 }));
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
