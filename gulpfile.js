import path from 'node:path';
import {exec, execFile} from 'node:child_process';
import {copyFile, lstat, mkdtemp, readdir, readFile, rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';

import {series, parallel, src, dest} from 'gulp';
import postcss from 'gulp-postcss';
import gulpif from 'gulp-if';
import jsonmin from 'gulp-jsonmin';
import htmlmin from 'gulp-htmlmin';
import imagemin from 'gulp-imagemin';
import {optipng, svgo} from 'gulp-imagemin';
import {ensureDir} from 'fs-extra/esm';
import recursiveReadDir from 'recursive-readdir';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const __dirname = import.meta.dirname;

const jsonMerge = require('gulp-merge-json');

const {
  default: {version: appVersion}
} = await import('./package.json', {with: {type: 'json'}});

const targetEnv = process.env.TARGET_ENV || 'chrome';
const isProduction = process.env.NODE_ENV === 'production';
// PNG optimization is optional; skipping it keeps the same pixels and allows
// production builds where the optional optipng binary is unavailable.
const optimizePng = isProduction && process.env.SKIP_PNG_OPTIMIZATION !== 'true';

const mv3 = ['chrome', 'edge', 'opera', 'safari'].includes(targetEnv);

const distDir = path.join(__dirname, 'dist', targetEnv);
let buildDir;

function initEnv() {
  process.env.BROWSERSLIST_ENV = targetEnv;
}

async function init() {
  initEnv();
  buildDir = await mkdtemp(path.join(tmpdir(), 'reverse-image-search-'));
}

async function updateBuildDirectory(source, destination) {
  await ensureDir(destination);
  const entries = await readdir(source, {withFileTypes: true});
  const byName = new Map(entries.map(entry => [entry.name, entry]));

  for (const existing of await readdir(destination, {withFileTypes: true})) {
    const staged = byName.get(existing.name);
    if (existing.isDirectory() && staged?.isDirectory()) continue;
    if (existing.isFile() && staged?.isFile()) continue;
    await rm(path.join(destination, existing.name), {recursive: true, force: true});
  }

  for (const entry of entries) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) await updateBuildDirectory(from, to);
    else await copyFile(from, to);
  }
}

async function publish() {
  // Keep the unpacked directories in place across builds so synced folders do
  // not create conflict copies when an output directory is recreated.
  const existing = await lstat(distDir).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing && !existing.isDirectory()) await rm(distDir);
  await updateBuildDirectory(buildDir, distDir);
}

async function checkChromeScripts() {
  if (targetEnv !== 'chrome' || !isProduction) return;

  const scripts = await recursiveReadDir(buildDir, [
    (file, stats) => stats.isFile() && !/\.[cm]?js$/.test(file)
  ]);
  for (const script of scripts) {
    const source = await readFile(script, 'utf8');
    if (/\bActiveXObject\b|document\.F\s*=\s*Object/.test(source)) {
      throw new Error(
        `Legacy Internet Explorer code in ${path.relative(buildDir, script)}`
      );
    }
  }
}

function js(done) {
  execFile(
    process.execPath,
    [
      require.resolve('webpack-cli/bin/cli.js'),
      'build', '--color', '--env', `appVersion=${appVersion}`, '--env', `mv3=${mv3}`,
      '--output-path', path.join(buildDir, 'src')
    ],
    function (err, stdout, stderr) {
      console.log(stdout);
      console.log(stderr);
      done(err);
    }
  );
}

function html() {
  const htmlSrc = ['src/**/*.html'];

  if (mv3 && !['firefox', 'safari'].includes(targetEnv)) {
    htmlSrc.push('!src/background/*.html');
  }


  return src(htmlSrc, {base: '.'})
    .pipe(gulpif(isProduction, htmlmin({collapseWhitespace: true})))
    .pipe(dest(buildDir));
}

function css() {
  return src(
    [
      'src/content/style.css',
      'src/select/pointer.css',
      'src/engines/css/*.css'
    ],
    {base: '.'}
  )
    .pipe(postcss())
    .pipe(dest(buildDir));
}

async function images(done) {
  const appIconsDir = path.join(buildDir, 'src/assets/icons/app');
  await ensureDir(appIconsDir);
  const appIconSvg = await readFile('src/assets/icons/app/icon.svg');
  const {width: appIconWidth} = await sharp(appIconSvg).metadata();
  const appIconSizes = [16, 19, 24, 32, 38, 48, 64, 96, 128];
  if (targetEnv === 'safari') {
    appIconSizes.push(256, 512, 1024);
  }
  for (const size of appIconSizes) {
    await sharp(appIconSvg, {density: Math.max(72, (72 * size) / appIconWidth)})
      .resize(size)
      .toFile(path.join(appIconsDir, `icon-${size}.png`));
  }

  if (optimizePng) {
    await new Promise(resolve => {
      src(path.join(appIconsDir, '*.png'), {
        encoding: false
      })
        .pipe(imagemin([optipng()]))
        .pipe(dest(appIconsDir))
        .on('error', done)
        .on('finish', resolve);
    });
  }

  if (targetEnv === 'firefox') {
    const engineIconsDir = path.join(buildDir, 'src/assets/icons/engines');
    await ensureDir(engineIconsDir);
    const pngPaths = await recursiveReadDir('src/assets/icons/engines', [
      '*.!(png)'
    ]);
    const menuIconSizes = [16, 32];
    for (const pngPath of pngPaths) {
      for (const size of menuIconSizes) {
        await sharp(pngPath)
          .resize(size)
          .toFile(path.join(buildDir, `${pngPath.slice(0, -4)}-${size}.png`));
      }
    }
    if (optimizePng) {
      await new Promise(resolve => {
        src(path.join(engineIconsDir, '*.png'), {
          encoding: false
        })
          .pipe(imagemin([optipng()]))
          .pipe(dest(engineIconsDir))
          .on('error', done)
          .on('finish', resolve);
      });
    }
  }

  await new Promise(resolve => {
    const sources = 'app|engines|misc';

    src(`src/assets/icons/@(${sources})/*.@(png|svg)`, {
      base: '.',
      encoding: false
    })
      .pipe(gulpif(isProduction, imagemin([svgo()])))
      .pipe(dest(buildDir))
      .on('error', done)
      .on('finish', resolve);
  });

}

async function fonts(done) {
  await new Promise(resolve => {
    src('src/assets/fonts/roboto.css', {base: '.'})
      .pipe(postcss())
      .pipe(dest(buildDir))
      .on('error', done)
      .on('finish', resolve);
  });

  await new Promise(resolve => {
    src(
      'node_modules/@fontsource/roboto/files/roboto-latin-@(400|500|700)-normal.woff2',
      {encoding: false}
    )
      .pipe(dest(path.join(buildDir, 'src/assets/fonts/files')))
      .on('error', done)
      .on('finish', resolve);
  });
}

async function locale(done) {
  const localesRootDir = path.join(__dirname, 'src/assets/locales');
  const localeDirs = (
    await Promise.all(
      (await readdir(localesRootDir)).map(async function (file) {
        if ((await lstat(path.join(localesRootDir, file))).isDirectory()) {
          return file;
        }
      })
    )
  ).filter(Boolean);

  for (const localeDir of localeDirs) {
    const localePath = path.join(localesRootDir, localeDir);
    // Keep the shared Hebrew source catalog while using Chrome's locale code.
    const outputLocale =
      targetEnv === 'chrome' && localeDir === 'iw' ? 'he' : localeDir;
    await new Promise(resolve => {
      src(
        [
          path.join(localePath, 'messages.json'),
          path.join(localePath, `messages-${targetEnv}.json`)
        ],
        {allowEmpty: true}
      )
        .pipe(
          jsonMerge({
            fileName: 'messages.json',
            edit: (parsedJson, file) => {
              if (isProduction) {
                for (let [key, value] of Object.entries(parsedJson)) {
                  if (value.hasOwnProperty('description')) {
                    delete parsedJson[key].description;
                  }
                }
              }
              return parsedJson;
            }
          })
        )
        .pipe(gulpif(isProduction, jsonmin()))
        .pipe(dest(path.join(buildDir, '_locales', outputLocale)))
        .on('error', done)
        .on('finish', resolve);
    });
  }

  if (targetEnv === 'chrome') {
    // The Store lists Norwegian as "no", while Chrome can load Bokmål as "nb".
    const localeRoot = path.join(buildDir, '_locales');
    await ensureDir(path.join(localeRoot, 'nb'));
    await copyFile(
      path.join(localeRoot, 'no', 'messages.json'),
      path.join(localeRoot, 'nb', 'messages.json')
    );
  }
}

function manifest() {
  return src(`src/assets/manifest/${targetEnv}.json`)
    .pipe(
      jsonMerge({
        fileName: 'manifest.json',
        edit: (parsedJson, file) => {
          parsedJson.version = appVersion;
          return parsedJson;
        }
      })
    )
    .pipe(gulpif(isProduction, jsonmin()))
    .pipe(dest(buildDir));
}

function license() {
  return src(['LICENSE', 'NOTICE']).pipe(dest(buildDir));
}

function checkEnv(done) {
  if (!['x64', 'ia32'].includes(process.arch)) {
    done();

    console.log(`
The current CPU architecture (${process.arch}) is not supported.
See README.md for build instructions.
`);

    process.exit(1);
  }
}

function build(done) {
  checkEnv(done);

  return series(
    init,
    parallel(js, html, css, images, fonts, locale, manifest, license),
    checkChromeScripts,
    publish
  )(async error => {
    try {
      if (buildDir) await rm(buildDir, {recursive: true, force: true});
    } catch (cleanupError) {
      done(error || cleanupError);
      return;
    }
    done(error);
  });
}

function zip(done) {
  checkEnv(done);

  exec(
    `web-ext build -s dist/${targetEnv} -a artifacts/${targetEnv} -n "{name}-{version}-${targetEnv}.zip" --overwrite-dest`,
    function (err, stdout, stderr) {
      console.log(stdout);
      console.log(stderr);
      done(err);
    }
  );
}

function inspect(done) {
  checkEnv(done);
  initEnv();

  exec(
    `npm run build:prod:chrome && \
    webpack --profile --json > report.json && \
    webpack-bundle-analyzer --mode static report.json dist/chrome/src && \
    sleep 3 && rm report.{json,html}`,
    {shell: '/bin/bash'},
    function (err, stdout, stderr) {
      console.log(stdout);
      console.log(stderr);
      done(err);
    }
  );
}

export {build, zip, inspect};
