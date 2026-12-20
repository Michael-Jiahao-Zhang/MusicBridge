// A read-only fixture. No account, browser tab or Apple service is used.
export function sampleCatalog() {
  const song = (id, name, artist, album, ms) => ({
    type: "songs",
    id: String(id),
    cid: String(id),
    name,
    artist,
    artistId: String(id + 200),
    album,
    ms,
    playable: true,
  });
  const tracks = [
    song(1, "Late Train", "Grey Harbour", "Window Seat", 201000),
    song(2, "Paper Lanterns", "Near North", "Sunday Lights", 223000),
    song(3, "Echoes", "Willow Street", "East", 179000),
    song(4, "Slow Tide", "The Alley Trio", "Harbor Walk", 235000),
  ];
  const cover = song(9, "Echoes", "Copper Bay", "Covers", 179000);
  const api = {
    catalog: async (sf, q) => ({
      items: q["filter[equivalents]"] ? tracks.filter((t) => t.id !== "3") : [],
    }),
    search: async (sf, q) =>
      [...tracks.filter((t) => t.id !== "3"), cover].filter((t) =>
        q.toLowerCase().includes(t.name.toLowerCase()),
      ),
  };
  return { tracks, dest: [tracks[1]], api };
}
