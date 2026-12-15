const BRASILIA = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

// Mesmo formato que a API devolve (horário de Brasília, sem fuso): o pipe `date` mostra como está,
// sem depender do fuso do computador de quem usa.
export function agoraEmBrasilia(): string {
  const p = Object.fromEntries(BRASILIA.formatToParts(new Date()).map(x => [x.type, x.value]));
  return `${p['year']}-${p['month']}-${p['day']}T${p['hour']}:${p['minute']}:${p['second']}`;
}
