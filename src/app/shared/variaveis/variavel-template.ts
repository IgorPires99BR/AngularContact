// Regras compartilhadas de "de onde sai o valor de cada variável {{n}} do template", usadas pelas
// telas de Disparos e Agendamentos. Espelham o ResolvedorDeVariaveis do backend, que é quem
// resolve de verdade no envio -- aqui serve para a prévia e para a validação antes de enviar.

export type CampoContato =
  | 'nome' | 'nomeCliente' | 'telefone' | 'valorFatura'
  | 'diaVencimento' | 'dataVencimento' | 'dataVencimentoMesAnterior' | 'taxaJuros' | 'taxaJurosMensal'
  | 'valorAtualizado' | 'valorAtualizadoMesAnterior' | 'pixCopiaECola' | 'linkPagamento'
  | 'linkCobrancaMesAtual' | 'linkCobrancaMesAnterior';

// 'mesAtual': nome do mês do envio ("Outubro"), igual pra todos -- num agendamento recorrente
// acompanha o mês de cada execução, porque o backend resolve na hora.
export type OrigemVariavel = 'fixo' | 'parametro' | 'mesAtual' | CampoContato;

export interface VariavelTemplate {
  origem: OrigemVariavel;
  valorFixo: string;
  // Só quando origem === 'parametro'.
  parametroId?: string | null;
}

export type TipoParametro = 'FIXO' | 'CAMPO_CONTATO';

// Parametro cadastrado por empresa (tela Parâmetros): FIXO guarda o texto em "valor";
// CAMPO_CONTATO guarda a chave de um CampoContato, resolvida por destinatário.
export interface ParametroEmpresa {
  id: string;
  empresaId: string;
  nome: string;
  descricao?: string | null;
  tipo: TipoParametro;
  valor: string;
}

// Os dados do contato que as variáveis podem usar (subconjunto do que /contato devolve).
export interface ContatoParaVariavel {
  nomeContato?: string | null;
  nomeCliente?: string | null;
  telefone: string;
  valorFatura?: number | null;
  diaVencimento?: number | null;
  taxaJuros?: number | null;
  taxaJurosMensal?: number | null;
}

export interface CampoContatoInfo {
  chave: CampoContato;
  rotulo: string;
}

export const CAMPOS_DO_CONTATO: CampoContatoInfo[] = [
  { chave: 'nome', rotulo: 'Nome do contato' },
  { chave: 'nomeCliente', rotulo: 'Nome do cliente (titular da fatura)' },
  { chave: 'telefone', rotulo: 'Telefone do contato' },
  { chave: 'valorFatura', rotulo: 'Valor da fatura' },
  { chave: 'diaVencimento', rotulo: 'Dia de vencimento' },
  { chave: 'dataVencimento', rotulo: 'Data de vencimento (dia do contato no mês atual)' },
  { chave: 'dataVencimentoMesAnterior', rotulo: 'Data de vencimento do mês anterior (cobrança em atraso)' },
  { chave: 'taxaJuros', rotulo: 'Taxa de juros' },
  { chave: 'taxaJurosMensal', rotulo: 'Taxa de juros mensal' },
  // Os três abaixo só funcionam em template marcado "gera cobrança"; os dois de Pix exigem a
  // cobrança Pix ativa nos dados bancários da empresa (o Pix é gerado no envio, na adquirente da empresa).
  { chave: 'valorAtualizado', rotulo: 'Valor atualizado (fatura + multa + juros)' },
  { chave: 'pixCopiaECola', rotulo: 'Pix copia e cola (gerado no envio)' },
  { chave: 'linkPagamento', rotulo: 'Link da página de pagamento Pix (gerado no envio)' },
  // Funcionam em qualquer template e não abrem cobrança: usam a que o contato já tem em aberto
  // (o backend só renova o Pix dela se tiver vencido). Sem essa cobrança, o contato não recebe.
  { chave: 'valorAtualizadoMesAnterior', rotulo: 'Valor atualizado do mês passado (fatura + multa + juros)' },
  { chave: 'linkCobrancaMesAtual', rotulo: 'Link da cobrança em aberto do mês atual (não gera nova)' },
  { chave: 'linkCobrancaMesAnterior', rotulo: 'Link da cobrança em aberto do mês passado (não gera nova)' },
];

export function rotuloDoCampo(chave: string): string {
  return CAMPOS_DO_CONTATO.find(c => c.chave === chave)?.rotulo ?? chave;
}

const FORMATO_BR = { minimumFractionDigits: 2, maximumFractionDigits: 2 };

// Mesmo formato do ResolvedorDeVariaveis.NomeDoMes: "outubro" capitalizado.
export function nomeDoMes(hoje: Date = new Date()): string {
  const mes = hoje.toLocaleDateString('pt-BR', { month: 'long' });
  return mes.charAt(0).toUpperCase() + mes.slice(1);
}

// Data de vencimento = dia do contato aplicado ao mês/ano de "hoje", com o dia clampado pro
// último dia do mês (dia 31 em abril vira 30). Mesmo critério do backend.
export function dataDeVencimento(dia: number | null | undefined, hoje: Date = new Date()): string {
  if (dia == null) return '';
  const ultimoDia = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate();
  const d = Math.min(dia, ultimoDia);
  return `${String(d).padStart(2, '0')}/${String(hoje.getMonth() + 1).padStart(2, '0')}/${hoje.getFullYear()}`;
}

// Mesmo dia, no mês anterior ao de "hoje" (janeiro vira dezembro do ano anterior). Dia 1 como base
// para o mês não pular: 31/03 menos um mês em JS cairia em 03/03.
export function dataDeVencimentoMesAnterior(dia: number | null | undefined, hoje: Date = new Date()): string {
  return dataDeVencimento(dia, new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1));
}

// Mesma regra do CalculoCobrancaPix no backend: depois do vencimento, multa única (taxaJuros %)
// mais juros pro rata dia (taxaJurosMensal % / 30 por dia de atraso).
// mesAnterior: vencimento no mês passado. A prévia não conhece a cobrança em aberto; no envio,
// se ela existir, o valor é o dela.
export function valorAtualizado(contato: ContatoParaVariavel, hoje: Date = new Date(), mesAnterior = false): number | null {
  if (contato.valorFatura == null) return null;
  const valor = contato.valorFatura;
  if (contato.diaVencimento == null) return valor;
  const mes = hoje.getMonth() - (mesAnterior ? 1 : 0);
  const ultimoDia = new Date(hoje.getFullYear(), mes + 1, 0).getDate();
  const vencimento = new Date(hoje.getFullYear(), mes, Math.min(contato.diaVencimento, ultimoDia));
  const dia = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  const atraso = Math.max(0, Math.round((dia.getTime() - vencimento.getTime()) / 86400000));
  if (atraso === 0) return valor;
  const arred = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  const multa = arred(valor * (contato.taxaJuros ?? 0) / 100);
  const juros = arred(valor * (contato.taxaJurosMensal ?? 0) / 100 / 30 * atraso);
  return valor + multa + juros;
}

function valorDoCampo(campo: string, contato: ContatoParaVariavel | null, hoje: Date): string {
  // Sem contato (prévia sem seleção): exemplo visível em vez de vazio.
  if (!contato) {
    switch (campo) {
      case 'nome': return 'Maria';
      case 'nomeCliente': return 'Maria Souza';
      case 'telefone': return '5511999990000';
      case 'valorFatura': return `R$ ${(405).toLocaleString('pt-BR', FORMATO_BR)}`;
      case 'diaVencimento': return '20';
      case 'dataVencimento': return dataDeVencimento(20, hoje);
      case 'dataVencimentoMesAnterior': return dataDeVencimentoMesAnterior(20, hoje);
      case 'taxaJuros':
      case 'taxaJurosMensal': return (2).toLocaleString('pt-BR', FORMATO_BR);
      case 'valorAtualizado': return `R$ ${(405).toLocaleString('pt-BR', FORMATO_BR)}`;
      case 'pixCopiaECola': return '00020126...(código Pix gerado no envio)';
      case 'linkPagamento': return 'https://.../pix/(gerado no envio)';
      case 'valorAtualizadoMesAnterior': return `R$ ${(405).toLocaleString('pt-BR', FORMATO_BR)}`;
      case 'linkCobrancaMesAtual':
      case 'linkCobrancaMesAnterior': return linkDaCobrancaEmAberto(campo, hoje);
      default: return '';
    }
  }

  switch (campo) {
    case 'nome': return contato.nomeContato || '';
    case 'nomeCliente': return contato.nomeCliente || '';
    case 'telefone': return contato.telefone || '';
    // Mesmo formato do ResolvedorDeVariaveis no backend, pra previa bater com o que sai na mensagem.
    case 'valorFatura': return contato.valorFatura != null ? `R$ ${contato.valorFatura.toLocaleString('pt-BR', FORMATO_BR)}` : '';
    case 'diaVencimento': return contato.diaVencimento != null ? String(contato.diaVencimento) : '';
    case 'dataVencimento': return dataDeVencimento(contato.diaVencimento, hoje);
    case 'dataVencimentoMesAnterior': return dataDeVencimentoMesAnterior(contato.diaVencimento, hoje);
    case 'taxaJuros': return contato.taxaJuros != null ? contato.taxaJuros.toLocaleString('pt-BR', FORMATO_BR) : '';
    case 'taxaJurosMensal': return contato.taxaJurosMensal != null ? contato.taxaJurosMensal.toLocaleString('pt-BR', FORMATO_BR) : '';
    case 'valorAtualizado': {
      const v = valorAtualizado(contato, hoje);
      return v != null ? `R$ ${v.toLocaleString('pt-BR', FORMATO_BR)}` : '';
    }
    // Não existe antes do envio: a prévia mostra um marcador, o backend troca pelo Pix real.
    case 'pixCopiaECola': return '(código Pix gerado no envio)';
    case 'linkPagamento': return '(link de pagamento gerado no envio)';
    case 'valorAtualizadoMesAnterior': {
      const v = valorAtualizado(contato, hoje, true);
      return v != null ? `R$ ${v.toLocaleString('pt-BR', FORMATO_BR)}` : '';
    }
    case 'linkCobrancaMesAtual':
    case 'linkCobrancaMesAnterior': return linkDaCobrancaEmAberto(campo, hoje);
    default: return '';
  }
}

function linkDaCobrancaEmAberto(campo: string, hoje: Date): string {
  const mes = new Date(hoje.getFullYear(), hoje.getMonth() - (campo === 'linkCobrancaMesAnterior' ? 1 : 0), 1);
  return `(link da cobrança em aberto de ${nomeDoMes(mes).toLowerCase()}/${mes.getFullYear()})`;
}

function parametroDaVariavel(v: VariavelTemplate, parametros: ParametroEmpresa[]): ParametroEmpresa | undefined {
  return v.origem === 'parametro' ? parametros.find(p => p.id === v.parametroId) : undefined;
}

// O valor muda de contato pra contato? Só texto fixo (direto ou por parâmetro FIXO) vale igual pra todos.
export function dependeDoContato(v: VariavelTemplate, parametros: ParametroEmpresa[]): boolean {
  if (v.origem === 'fixo' || v.origem === 'mesAtual') return false;
  if (v.origem === 'parametro') return parametroDaVariavel(v, parametros)?.tipo === 'CAMPO_CONTATO';
  return true;
}

export function valorDaVariavel(
  v: VariavelTemplate, contato: ContatoParaVariavel | null,
  parametros: ParametroEmpresa[], hoje: Date = new Date()
): string {
  if (v.origem === 'fixo') return v.valorFixo;
  if (v.origem === 'mesAtual') return nomeDoMes(hoje);

  if (v.origem === 'parametro') {
    const p = parametroDaVariavel(v, parametros);
    if (!p) return '';
    return p.tipo === 'CAMPO_CONTATO' ? valorDoCampo(p.valor, contato, hoje) : p.valor;
  }

  return valorDoCampo(v.origem, contato, hoje);
}

// Variável configurada de forma incompleta (texto fixo em branco, parâmetro não escolhido ou
// que foi excluído) -- impede salvar/enviar.
export function variavelIncompleta(v: VariavelTemplate, parametros: ParametroEmpresa[]): boolean {
  if (v.origem === 'fixo') return !v.valorFixo.trim();
  if (v.origem === 'parametro') return !parametroDaVariavel(v, parametros);
  return false;
}

// Valor do <select> de origem: 'fixo', um campo do contato ou 'parametro:<id>'.
export function selecaoDaVariavel(v: VariavelTemplate): string {
  return v.origem === 'parametro' ? `parametro:${v.parametroId ?? ''}` : v.origem;
}

export function variavelDaSelecao(selecao: string): Partial<VariavelTemplate> {
  if (selecao.startsWith('parametro:')) {
    return { origem: 'parametro', parametroId: selecao.slice('parametro:'.length) };
  }
  return { origem: selecao as OrigemVariavel, parametroId: null };
}

export function dicaDaVariavel(v: VariavelTemplate, parametros: ParametroEmpresa[]): string {
  if (v.origem === 'fixo') return '';
  if (v.origem === 'mesAtual') {
    return `Todos recebem o nome do mês em que a mensagem for enviada (hoje: "${nomeDoMes()}").`;
  }

  if (v.origem === 'parametro') {
    const p = parametroDaVariavel(v, parametros);
    if (!p) return 'Escolha um dos parâmetros cadastrados.';
    return p.tipo === 'CAMPO_CONTATO'
      ? `Cada contato recebe o campo "${rotuloDoCampo(p.valor)}" dele, resolvido no momento do envio.`
      : `Todos recebem o texto fixo do parâmetro: "${p.valor}".`;
  }

  if (v.origem === 'linkCobrancaMesAtual' || v.origem === 'linkCobrancaMesAnterior') {
    const mes = new Date(new Date().getFullYear(), new Date().getMonth() - (v.origem === 'linkCobrancaMesAnterior' ? 1 : 0), 1);
    return `Cada contato recebe o link da cobrança que já tem em aberto com vencimento em ${nomeDoMes(mes).toLowerCase()}. `
      + 'Nenhuma cobrança nova é criada; quem não tiver essa cobrança em aberto não recebe a mensagem.';
  }
  if (v.origem === 'valorAtualizadoMesAnterior') {
    return 'Se o contato tem cobrança em aberto do mês passado, sai o valor dela com multa e juros do dia; '
      + 'senão, a fatura do cadastro com os encargos desde o vencimento do mês passado.';
  }

  return `Cada contato recebe o campo "${rotuloDoCampo(v.origem)}" dele, resolvido no momento do envio.`;
}
