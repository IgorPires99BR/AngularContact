import { Component, signal, inject, OnDestroy, OnInit, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpParams } from '@angular/common/http';
import { AuthService } from '../../core/services/auth';
import { environment } from '../../../environments/environment';
import { extrairMensagemErro } from '../../core/utils/erro-api.util';

interface RelatorioMensagem {
  direcao: 'Enviada' | 'Recebida';
  numeroOrigem: string;
  numeroDestino: string;
  conteudo: string;
  dataHora: string;
  status: string | null;
  // De onde saiu o disparo (Disparador, Agendador, Flow, Chat). Nulo pra mensagem recebida.
  origem: string | null;
  // Codigo + descricao do erro da Meta (ex: 131049), quando a entrega falhou depois de aceita.
  motivoFalha: string | null;
  // Quem enviou (Disparador e Chat manual) ou "SISTEMA" (envios automáticos). Nulo na recebida.
  usuario: string | null;
  // Empresa dona do número (o admin da plataforma vê todas na mesma lista).
  nomeEmpresa: string | null;
  // Contato do outro lado da conversa: destino na enviada, remetente na recebida.
  nomeContato: string | null;
}

// Mesmos valores do SituacaoRelatorioMensagem do backend: o filtro roda na consulta, não na página carregada.
type Situacao = '' | 'ENVIADAS' | 'RECEBIDAS' | 'ERRO' | 'INCERTAS' | 'AGUARDANDO' | 'ENTREGUES' | 'LIDAS';

const SITUACOES: { valor: Situacao; rotulo: string }[] = [
  { valor: '', rotulo: 'Todas as mensagens' },
  { valor: 'ENVIADAS', rotulo: '📤 Enviadas' },
  { valor: 'RECEBIDAS', rotulo: '📥 Recebidas' },
  { valor: 'ERRO', rotulo: '❌ Com erro na entrega' },
  { valor: 'INCERTAS', rotulo: '⚠ Envio incerto' },
  { valor: 'AGUARDANDO', rotulo: '⏳ Aguardando entrega' },
  { valor: 'ENTREGUES', rotulo: '✅ Entregues' },
  { valor: 'LIDAS', rotulo: '👁 Lidas' },
];

interface TextoCompleto {
  texto: string;
  esquerda: number;
  // Abre para o lado com mais espaço: preso pelo topo (abaixo da linha) ou pela base (acima).
  topo: number | null;
  base: number | null;
  alturaMaxima: number;
}

// Mesma largura do .rel-tooltip no CSS.
const LARGURA_TOOLTIP = 420;

@Component({
  selector: 'app-relatorio-mensagens',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './relatorio-mensagens.component.html',
  styleUrls: ['../shared-crud.css', './relatorio-mensagens.component.css'],
})
export class RelatorioMensagensComponent implements OnInit, OnDestroy {
  private http = inject(HttpClient);
  private authService = inject(AuthService);

  private readonly API_URL = `${environment.apiUrl}/relatorio`;
  private empresaId = this.authService.empresaIdSignal;

  mensagens = signal<RelatorioMensagem[]>([]);
  carregando = signal(false);
  response = signal('');
  search = signal('');

  dataInicio = signal('');
  dataFim = signal('');
  situacao = signal<Situacao>('');
  readonly situacoes = SITUACOES;

  enviadas = computed(() => this.mensagens().filter(m => m.direcao === 'Enviada').length);
  recebidas = computed(() => this.mensagens().filter(m => m.direcao === 'Recebida').length);
  comErro = computed(() => this.mensagens().filter(m => m.status === 'failed').length);

  mensagensFiltradas = computed(() => {
    const termo = this.search().toLowerCase().trim();
    if (!termo) return this.mensagens();
    return this.mensagens().filter(m =>
      m.numeroOrigem?.toLowerCase().includes(termo) ||
      m.numeroDestino?.toLowerCase().includes(termo) ||
      m.conteudo?.toLowerCase().includes(termo) ||
      m.usuario?.toLowerCase().includes(termo) ||
      m.nomeEmpresa?.toLowerCase().includes(termo) ||
      m.nomeContato?.toLowerCase().includes(termo)
    );
  });

  textoCompleto = signal<TextoCompleto | null>(null);
  private timerTooltip?: ReturnType<typeof setTimeout>;

  ngOnInit() {
    this.buscar();
  }

  ngOnDestroy() {
    this.cancelarFechamento();
  }

  abrirTextoCompleto(evento: Event, texto: string) {
    this.cancelarFechamento();
    if (!texto) {
      this.textoCompleto.set(null);
      return;
    }

    const celula = (evento.currentTarget as HTMLElement).getBoundingClientRect();
    const abaixo = window.innerHeight - celula.bottom;
    const abreAbaixo = abaixo >= celula.top;
    this.textoCompleto.set({
      texto,
      esquerda: Math.max(8, Math.min(celula.left, window.innerWidth - LARGURA_TOOLTIP - 8)),
      topo: abreAbaixo ? celula.bottom : null,
      base: abreAbaixo ? null : window.innerHeight - celula.top,
      alturaMaxima: (abreAbaixo ? abaixo : celula.top) - 12,
    });
  }

  // Com folga, para dar tempo de levar o mouse até o balão e rolar uma mensagem longa.
  agendarFechamento() {
    this.cancelarFechamento();
    this.timerTooltip = setTimeout(() => this.textoCompleto.set(null), 150);
  }

  cancelarFechamento() {
    clearTimeout(this.timerTooltip);
  }

  fecharTextoCompleto() {
    this.cancelarFechamento();
    this.textoCompleto.set(null);
  }

  buscar() {
    const empId = this.empresaId();
    if (!empId) {
      this.response.set('⚠ Empresa não identificada no sistema.');
      return;
    }

    this.carregando.set(true);
    this.response.set('');

    let params = new HttpParams().set('pagina', 0).set('tamanho', 200);
    if (this.dataInicio()) params = params.set('dataInicio', this.dataInicio());
    if (this.dataFim()) params = params.set('dataFim', this.dataFim());
    if (this.situacao()) params = params.set('situacao', this.situacao());

    // A empresa vem do token; admin da plataforma recebe o histórico de todas.
    this.http.get<{ mensagens: RelatorioMensagem[] }>(`${this.API_URL}/mensagens`, { params })
      .subscribe({
        next: (res) => {
          this.mensagens.set(res.mensagens || []);
          this.carregando.set(false);
          if ((res.mensagens || []).length === 0) {
            this.response.set('Nenhuma mensagem encontrada para os filtros selecionados.');
          }
        },
        error: (err) => {
          this.carregando.set(false);
          this.response.set(`❌ ${extrairMensagemErro(err, 'Erro ao carregar o relatório de mensagens.')}`);
        }
      });
  }

  limparFiltroData() {
    this.dataInicio.set('');
    this.dataFim.set('');
    this.situacao.set('');
    this.buscar();
  }

  trocarSituacao(valor: Situacao) {
    this.situacao.set(valor);
    this.buscar();
  }

  // O outro lado da conversa é o contato; o número da empresa fica na coluna Empresa.
  numeroDoContato(m: RelatorioMensagem): string {
    return m.direcao === 'Enviada' ? m.numeroDestino : m.numeroOrigem;
  }

  numeroDaEmpresa(m: RelatorioMensagem): string {
    return m.direcao === 'Enviada' ? m.numeroOrigem : m.numeroDestino;
  }

  // Enviada sem status ainda: aceita pela Meta aguardando o webhook, ou incerta (a fila não sabe se saiu).
  statusLabel(m: RelatorioMensagem): string {
    if (m.direcao === 'Enviada' && !m.status) return m.motivoFalha ? 'Incerto' : 'Aguardando';
    return this.rotuloDoStatus(m.status);
  }

  statusClass(m: RelatorioMensagem): string {
    if (m.direcao === 'Enviada' && !m.status) return m.motivoFalha ? 'badge-warn' : 'badge-muted';
    return this.statusBadgeClass(m.status);
  }

  private rotuloDoStatus(status: string | null): string {
    if (!status) return '—';
    const mapa: Record<string, string> = {
      sent: 'Enviada',
      delivered: 'Entregue',
      read: 'Lida',
      failed: 'Falhou'
    };
    return mapa[status] || status;
  }

  statusBadgeClass(status: string | null): string {
    if (!status) return 'badge-muted';
    if (status === 'read') return 'badge-blue';
    if (status === 'delivered' || status === 'sent') return 'badge-green';
    if (status === 'failed') return 'badge-danger';
    return 'badge-muted';
  }

  origemBadgeClass(origem: string | null): string {
    if (origem === 'Disparador de Mensagem') return 'badge-blue';
    if (origem === 'Agendador Automático') return 'badge-violet';
    if (origem === 'Flow Automático') return 'badge-green';
    if (origem === 'Chat Manual') return 'badge-warn';
    return 'badge-muted';
  }
}
