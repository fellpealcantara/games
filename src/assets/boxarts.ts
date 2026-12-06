// Local retro games official boxarts & hero artwork registry bundled with Vite
const boxartModules = import.meta.glob<string>('./images/boxarts/*.{png,jpg,jpeg,webp}', {
  eager: true,
  import: 'default',
});

const heroModules = import.meta.glob<string>('./images/game_heroes/*.{png,jpg,jpeg,webp}', {
  eager: true,
  import: 'default',
});

const boxartMap = new Map<string, string>();
for (const [path, url] of Object.entries(boxartModules)) {
  const filename = path.split('/').pop() ?? '';
  const id = filename.replace(/\.(png|jpg|jpeg|webp)$/i, '');
  boxartMap.set(id, url);
}

const heroMap = new Map<string, string>();
for (const [path, url] of Object.entries(heroModules)) {
  const filename = path.split('/').pop() ?? '';
  const id = filename.replace(/\.(png|jpg|jpeg|webp)$/i, '');
  heroMap.set(id, url);
}

export function getGameBoxartUrl(gameId: string): string | undefined {
  return boxartMap.get(gameId);
}

export function getGameHeroUrl(gameId: string): string | undefined {
  return heroMap.get(gameId) ?? boxartMap.get(gameId);
}
