import { parseYoutubeAtomFeed } from './youtube-atom-feed';

// Extrait réel (réduit) du flux https://www.youtube.com/feeds/videos.xml?channel_id=UC__xRB5L4toU9yYawt_lIKg
const FEED = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
 <yt:channelId>__xRB5L4toU9yYawt_lIKg</yt:channelId>
 <title>BLAST, Le souffle de l'info</title>
 <entry>
  <id>yt:video:PTWrB3cwPW0</id>
  <yt:videoId>PTWrB3cwPW0</yt:videoId>
  <yt:channelId>UC__xRB5L4toU9yYawt_lIKg</yt:channelId>
  <title>SORCIÈRES, DE LA RÉPRESSION PATRIARCALE A L'ÉMANCIPATION FÉMINISTE</title>
  <published>2026-11-28T09:00:11+00:00</published>
  <updated>2026-11-28T09:18:18+00:00</updated>
  <media:group>
   <media:title>SORCIÈRES</media:title>
   <media:thumbnail url="https://i1.ytimg.com/vi/PTWrB3cwPW0/hqdefault.jpg" width="480" height="360"/>
   <media:description>Soutenez Blast &amp; partagez</media:description>
  </media:group>
 </entry>
 <entry>
  <yt:videoId>abcdefghijk</yt:videoId>
  <title>Sans description</title>
  <published>2026-11-27T19:30:00+00:00</published>
  <media:group><media:description></media:description></media:group>
 </entry>
 <entry>
  <title>Entrée invalide sans id</title>
  <published>2026-11-27T19:30:00+00:00</published>
 </entry>
</feed>`;

describe('parseYoutubeAtomFeed', () => {
  it('extrait id, titre, description et date de chaque vidéo', async () => {
    const entries = await parseYoutubeAtomFeed(FEED);

    expect(entries).toHaveLength(2);
    expect(entries[0]).toEqual({
      videoId: 'PTWrB3cwPW0',
      title: 'SORCIÈRES, DE LA RÉPRESSION PATRIARCALE A L\'ÉMANCIPATION FÉMINISTE',
      description: 'Soutenez Blast & partagez',
      publishedAt: new Date('2026-11-28T09:00:11Z'),
    });
    expect(entries[1].videoId).toBe('abcdefghijk');
    expect(entries[1].description).toBe('');
  });

  it('renvoie une liste vide pour un flux sans entrée', async () => {
    const entries = await parseYoutubeAtomFeed(
      '<feed xmlns="http://www.w3.org/2005/Atom"><title>vide</title></feed>',
    );
    expect(entries).toEqual([]);
  });
});
