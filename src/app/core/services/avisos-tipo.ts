export type TipoAviso = 'sucesso' | 'erro' | 'alerta' | 'carregando' | 'info';

export const TITULOS_AVISO: Record<TipoAviso, string> = {
  sucesso: 'Concluído',
  erro: 'Não deu certo',
  alerta: 'Atenção',
  carregando: 'Processando',
  info: 'Aviso',
};

// As telas montam as mensagens com um emoji na frente ("✅ Salvo", "❌ Erro ao...").
// É esse emoji que diz o tipo do aviso.
export function tipoDoAviso(texto: string): TipoAviso {
  const t = (texto || '').trim();
  if (/^(✅|🎉|✔)/u.test(t)) return 'sucesso';
  if (/^(❌|⛔|🚫|✖)/u.test(t)) return 'erro';
  if (/^⚠/u.test(t)) return 'alerta';
  if (/^(⏳|🔄|⌛)/u.test(t)) return 'carregando';
  return 'info';
}

export function tituloDoAviso(tipo: TipoAviso): string {
  return TITULOS_AVISO[tipo];
}
