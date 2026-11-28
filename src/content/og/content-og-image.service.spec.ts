import { decode } from 'jpeg-js';
import { CONTENT_OG_CONTENT_TYPE, rasterizeToJpeg } from './content-og-image.service';
import { VolumeContentOgStorage } from './content-og-storage';

// satori charge son WASM par import dynamique, non supporté par Jest sans flag :
// on teste ici l'étape SVG -> JPEG. La taille sur de vrais contenus est mesurée
// dans le rapport (97 à 170 Ko contre 516 à 937 Ko en PNG).
describe('rasterizeToJpeg', () => {
  it('produit un JPEG 1200x630 bien sous 300 Ko, même avec du bruit photo', () => {
    const rects: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const color = (i * 7919 * 104729) % 0x1000000;
      rects.push(
        `<rect x="${(i * 37) % 1200}" y="${(i * 91) % 630}" width="13" height="11" fill="#${color.toString(16).padStart(6, '0')}"/>`,
      );
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">` +
      `<rect width="1200" height="630" fill="#0a0a0f"/>${rects.join('')}</svg>`;

    const image = rasterizeToJpeg(svg);

    expect(CONTENT_OG_CONTENT_TYPE).toBe('image/jpeg');
    expect(image.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    const { width, height } = decode(image);
    expect([width, height]).toEqual([1200, 630]);
    expect(image.length).toBeLessThan(300 * 1024);
  });
});

describe('VolumeContentOgStorage', () => {
  it('versionne le fichier de cache pour ne plus servir les anciens PNG', () => {
    const file = new VolumeContentOgStorage().fileFor('relevepeste', '377870');
    expect(file).toMatch(/content-v2-relevepeste-377870\.jpg$/);
  });
});
