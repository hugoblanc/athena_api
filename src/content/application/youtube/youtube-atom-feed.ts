import { lastValueFrom } from 'rxjs';
import { FormatService } from '../../../helper/format/format.service';

/**
 * Vidéo lue dans le flux Atom public d'une chaîne YouTube
 * (`https://www.youtube.com/feeds/videos.xml?channel_id=...`).
 * Ce flux ne demande ni clé ni quota et contient les 15 dernières vidéos.
 */
export interface AtomVideoEntry {
  videoId: string;
  title: string;
  description: string;
  publishedAt: Date;
}

function first(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

function text(value: unknown): string {
  const v = first(value);
  if (typeof v === 'string') {
    return v;
  }
  // xml2js renvoie { _: 'texte', $: {...} } quand l'élément porte des attributs.
  if (v && typeof v === 'object' && typeof (v as { _?: unknown })._ === 'string') {
    return (v as { _: string })._;
  }
  return '';
}

/**
 * Transforme le XML du flux Atom en entrées vidéo.
 * Les entrées sans identifiant ou sans date valide sont ignorées.
 */
export async function parseYoutubeAtomFeed(xml: string): Promise<AtomVideoEntry[]> {
  const parsed = await lastValueFrom(FormatService.decodeXML(xml));
  const entries: unknown[] = parsed?.feed?.entry ?? [];

  return entries
    .map((entry: any): AtomVideoEntry | null => {
      const videoId = text(entry['yt:videoId']);
      const publishedAt = new Date(text(entry.published));
      if (!videoId || isNaN(publishedAt.getTime())) {
        return null;
      }
      const group = first(entry['media:group']) as any;
      return {
        videoId,
        title: text(entry.title),
        description: group ? text(group['media:description']) : '',
        publishedAt,
      };
    })
    .filter((entry): entry is AtomVideoEntry => entry != null);
}
