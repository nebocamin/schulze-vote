/**
 * Schulze-Methode.
 *
 * @param {number} n Anzahl der Optionen (Indizes 0..n-1)
 * @param {number[][][]} ballots Stimmzettel; jeder ist eine Liste von Rang-Gruppen,
 *   beste zuerst. Optionen in derselben Gruppe sind gleichauf, z. B. [[2], [0, 1], [3]].
 * @returns {{ d: number[][], p: number[][], ranking: number[][], winners: number[] }}
 *   d = paarweise Präferenzen (d[i][j] = Anzahl, die i gegenüber j vorziehen),
 *   p = Stärken der stärksten Pfade, ranking = Rang-Gruppen des Ergebnisses.
 */
export function schulze(n, ballots) {
  const d = square(n);
  for (const ballot of ballots) {
    const rank = new Array(n).fill(Infinity);
    ballot.forEach((group, r) => group.forEach((i) => { rank[i] = r; }));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i !== j && rank[i] < rank[j]) d[i][j]++;
      }
    }
  }

  const p = square(n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i !== j && d[i][j] > d[j][i]) p[i][j] = d[i][j];
    }
  }
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      if (i === k) continue;
      for (let j = 0; j < n; j++) {
        if (j === i || j === k) continue;
        p[i][j] = Math.max(p[i][j], Math.min(p[i][k], p[k][j]));
      }
    }
  }

  // Die Schulze-Relation ist transitiv: Wer i schlägt, schlägt auch alles, was i schlägt.
  // Gleiche Anzahl geschlagener Optionen bedeutet daher, dass keine die andere schlägt.
  const wins = Array.from({ length: n }, (_, i) => {
    let count = 0;
    for (let j = 0; j < n; j++) if (i !== j && p[i][j] > p[j][i]) count++;
    return count;
  });
  const order = [...Array(n).keys()].sort((a, b) => wins[b] - wins[a] || a - b);
  const ranking = [];
  for (const i of order) {
    const last = ranking.at(-1);
    if (last && wins[last[0]] === wins[i]) last.push(i);
    else ranking.push([i]);
  }

  return { d, p, ranking, winners: ranking[0] ?? [] };
}

function square(n) {
  return Array.from({ length: n }, () => new Array(n).fill(0));
}
