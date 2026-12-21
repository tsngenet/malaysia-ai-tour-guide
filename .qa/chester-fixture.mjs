// Synthetic tones for isolated trip tests only. This module never loads any ZIP.
export const names = [
  'Welcome',
  'Batu Caves',
  'Istana Negara',
  'Masjid Negara',
  'Old Railway Station',
  'Lunch',
  'Petaling Street',
  'Kwai Chai Hong',
  'Dataran Merdeka',
  'Sultan Abdul Samad Building',
  'Menara Kuala Lumpur',
  'Petronas Twin Towers',
  'Farewell',
];
export function tones() {
  return names.map((name, i) => {
    const bytes = new Uint8Array(64044 + 1600 * i),
      data = new DataView(bytes.buffer);
    const label = (offset, s) => bytes.set(new TextEncoder().encode(s), offset);
    label(0, 'RIFF');
    data.setUint32(4, bytes.length - 8, true);
    label(8, 'WAVEfmt ');
    data.setUint32(16, 16, true);
    data.setUint16(20, 1, true);
    data.setUint16(22, 1, true);
    data.setUint32(24, 8000, true);
    data.setUint32(28, 16000, true);
    data.setUint16(32, 2, true);
    data.setUint16(34, 16, true);
    label(36, 'data');
    data.setUint32(40, bytes.length - 44, true);
    for (let j = 44; j < bytes.length; j += 2)
      data.setInt16(j, Math.round(550 * Math.sin(j / (7 + i))), true);
    return {
      name,
      kind: [0, 5, 12].includes(i) ? 'announcement' : 'arrival',
      english: name,
      clip: new File([bytes], 'tone-' + i + '.wav', { type: 'audio/wav' }),
    };
  });
}

export { tones as readChesterPack };
