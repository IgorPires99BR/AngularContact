import { Component, signal, computed, inject, OnInit, OnDestroy, ViewChild, ElementRef, AfterViewChecked } from '@angular/core';
import { CommonModule, formatDate } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { AuthService } from '../../core/services/auth';
import { ChatNotificationService } from '../../core/services/chat-notification';
import { NotificacaoSonoraService } from '../../core/services/notificacao-sonora';
import { environment } from '../../../environments/environment';
import * as signalR from '@microsoft/signalr';
import { TemplateMessagePipe } from '../../shared/pipes/template-message.pipe';
import { extrairMensagemErro } from '../../core/utils/erro-api.util';
import { agoraEmBrasilia } from '../../core/utils/horario-brasilia.util';
import { AssistenteIaBotaoComponent } from '../../shared/assistente-ia/assistente-ia-botao';
import { BotaoMensagem, CabecalhoMensagem, MensagemWhatsappComponent } from '../../shared/mensagem-whatsapp/mensagem-whatsapp';

interface ChatItem {
  contatoId: string;
  nomeContato: string;
  // Empresa cliente do contato (NomeCliente do cadastro), só quando difere do nome da pessoa.
  nomeCliente?: string | null;
  telefone: string;
  ultimaMensagem: string;
  dataUltimaMensagem: string;
  quantidadeNaoLidas: number;
  color?: string;
  initials?: string;
  respondendoPorFlow?: boolean;
  flowAssumido?: boolean;
  aguardandoAtendente?: boolean;
}

interface Message {
  from: 'bot' | 'user' | 'step' | 'recebida' | 'enviada';
  text: string;
  time?: string;
  contatoId?: string;
  wamid?: string;
  status?: 'sent' | 'delivered' | 'read' | 'failed';
  midiaId?: string;
  // video também cobre GIF (o WhatsApp manda GIF como mp4); sticker = figurinha.
  tipoMidia?: 'image' | 'audio' | 'document' | 'video' | 'sticker';
  previewUrl?: string;
  erro?: string;
  // Só em template enviado: cabeçalho (mídia), rodapé e botões, além do corpo em text.
  template?: TemplateNoChat | null;
  cabecalho?: CabecalhoMensagem | null;
}

interface TemplateNoChat {
  tipoCabecalho: 'NONE' | 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT';
  textoCabecalho?: string | null;
  urlMidiaCabecalho?: string | null;
  rodape?: string | null;
  botoes: BotaoMensagem[];
}

@Component({
  selector: 'app-chats',
  standalone: true,
  imports: [CommonModule, FormsModule, TemplateMessagePipe, AssistenteIaBotaoComponent, MensagemWhatsappComponent],
  templateUrl: './chats.component.html',
  styleUrls: ['./chats.component.css'],
})
export class ChatsComponent implements OnInit, OnDestroy, AfterViewChecked {
  @ViewChild('scrollContainer') private scrollContainer!: ElementRef;

  private http = inject(HttpClient);
  private authService = inject(AuthService);
  private chatNotification = inject(ChatNotificationService);
  notificacaoSonora = inject(NotificacaoSonoraService);

  private empresaId = this.authService.empresaIdSignal;

  private readonly API_URL = `${environment.apiUrl}/chat`;
  private readonly DISPARADOR_URL = `${environment.apiUrl}/disparador`;

  private hubConnection?: signalR.HubConnection;
  private shouldScrollToBottom = false;
  private shouldRestoreScroll: number | null = null;

  private readonly TAMANHO_PAGINA = 30;
  private paginaAtual = 0;
  temMaisMensagens = signal(true);
  carregandoPagina = signal(false);

  search = signal('');
  selectedId = signal<string | null>(null);
  draft = signal('');
  response = signal('');

  chats = signal<ChatItem[]>([]);
  activeMessages = signal<Message[]>([]);

  private colors = [
    'linear-gradient(135deg,#3D6EE8,#4B7BFF)',
    'linear-gradient(135deg,#F59E0B,#FBBF24)',
    'linear-gradient(135deg,#22C55E,#4ADE80)',
    'linear-gradient(135deg,#6366F1,#8B5CF6)'
  ];

  ngOnInit() {
    this.carregarConversas();
    this.iniciarSignalR();
  }

  ngAfterViewChecked() {
    if (this.shouldScrollToBottom) {
      this.scrollToBottom();
      this.shouldScrollToBottom = false;
    }
    if (this.shouldRestoreScroll !== null) {
      const el = this.scrollContainer?.nativeElement;
      if (el) {
        el.scrollTop = el.scrollHeight - this.shouldRestoreScroll;
      }
      this.shouldRestoreScroll = null;
    }
  }

  ngOnDestroy() {
    this.hubConnection?.stop();
  }

  // --- CONEXÃO SIGNALR EM TEMPO REAL ---
  private iniciarSignalR() {
    const idEmpresa = this.empresaId();
    if (!idEmpresa) return;

    this.hubConnection = new signalR.HubConnectionBuilder()
      // O hub exige login: o JWT vai na query (WebSocket não manda cabeçalho). Factory, e não
      // valor fixo, para a reconexão pegar o token atual.
      .withUrl(`${environment.apiUrl}/hubs/chat`, { accessTokenFactory: () => this.authService.getToken() ?? '' })
      .withAutomaticReconnect()
      .build();

    this.hubConnection.start()
      .then(() => {
        console.log('SignalR Conectado!');
        this.hubConnection?.invoke('EntrarNoGrupo', idEmpresa);
      })
      .catch(err => console.error('Erro ao conectar SignalR:', err));

    this.hubConnection.on('ReceberNovaMensagem', (mensagemRecebida: any) => {
      this.notificacaoSonora.tocar();
      this.tratarMensagemEmTempoReal(mensagemRecebida);
    });

    // Mensagem que a PLATAFORMA enviou (resposta do bot, disparo, boas-vindas). Sem escutar
    // isso, a resposta do flow só aparecia depois de recarregar a página.
    this.hubConnection.on('ReceberMensagemEnviada', (evt: any) => {
      this.tratarMensagemEnviadaEmTempoReal(evt);
    });

    this.hubConnection.on('AtualizaStatusEntrega', (evt: any) => {
      this.tratarStatusEntregaEmTempoReal(evt);
    });
  }

  private tratarStatusEntregaEmTempoReal(evt: any) {
    const wamid = evt?.wamid || evt?.Wamid;
    const status = evt?.status || evt?.Status;
    const erro = evt?.erro || evt?.Erro;
    if (!wamid || !status) return;

    this.activeMessages.update(msgs =>
      msgs.map(m => m.wamid === wamid ? { ...m, status, erro } : m)
    );

    if (status === 'failed' && erro) {
      this.response.set(`❌ Mensagem não entregue: ${erro}`);
    }
  }

  private tratarMensagemEmTempoReal(msg: any) {
    const contatoIdMsg = msg.contatoId || msg.ContatoId;
    const conteudo = msg.conteudo || msg.Conteudo || msg.text || msg;
    const midiaId = msg.midiaId || msg.MidiaId;
    const tipoMidia = msg.tipoMidia || msg.TipoMidia;
    const agora = agoraEmBrasilia();
    const timeStr = this.dataHoraDoBalao(agora);

    // 1. Se a mensagem recebida pertence ao chat aberto no momento
    if (this.selectedId() === contatoIdMsg) {
      this.activeMessages.update(msgs => [
        ...msgs,
        { from: 'user', text: conteudo, time: timeStr, midiaId, tipoMidia }
      ]);
      this.shouldScrollToBottom = true;
    }

    // 2. Conversa de contato que ainda nao esta na lista (todo lead novo, por exemplo):
    // recarrega do servidor, senao ela so aparecia ao trocar de aba e voltar -- era o caso
    // de quem chega por anuncio.
    if (contatoIdMsg && !this.chats().some(c => c.contatoId === contatoIdMsg)) {
      this.carregarConversas();
      return;
    }

    // 3. Atualiza a lista lateral com a última mensagem e contador
    this.chats.update(lista =>
      lista.map(c => {
        if (c.contatoId === contatoIdMsg) {
          const isSelected = this.selectedId() === contatoIdMsg;
          return {
            ...c,
            ultimaMensagem: conteudo,
            dataUltimaMensagem: agora,
            quantidadeNaoLidas: isSelected ? 0 : (c.quantidadeNaoLidas + 1)
          };
        }
        return c;
      })
    );
    this.chatNotification.setFromChats(this.chats());
  }

  // Bolha do nosso lado: entra no chat aberto e atualiza a previa na lista lateral.
  private tratarMensagemEnviadaEmTempoReal(evt: any) {
    const contatoIdMsg = evt?.contatoId || evt?.ContatoId;
    const conteudo = evt?.conteudo || evt?.Conteudo;
    if (!contatoIdMsg || !conteudo) return;

    const agora = agoraEmBrasilia();
    const hora = this.dataHoraDoBalao(agora);

    if (this.selectedId() === contatoIdMsg) {
      this.activeMessages.update(msgs => [
        ...msgs,
        { from: 'bot', text: conteudo, time: hora, wamid: evt?.wamid || evt?.Wamid }
      ]);
      this.shouldScrollToBottom = true;
    }

    if (!this.chats().some(c => c.contatoId === contatoIdMsg)) {
      this.carregarConversas();
      return;
    }

    this.chats.update(lista => lista.map(c =>
      c.contatoId === contatoIdMsg
        ? { ...c, ultimaMensagem: conteudo, dataUltimaMensagem: agora }
        : c
    ));
  }

  // Igual ao que a API manda no histórico (ListaMensagemRecebidaHandler).
  private dataHoraDoBalao(data: string): string {
    return formatDate(data, 'dd/MM/yyyy HH:mm', 'pt-BR');
  }

  private scrollToBottom(): void {
    try {
      if (this.scrollContainer) {
        this.scrollContainer.nativeElement.scrollTop = this.scrollContainer.nativeElement.scrollHeight;
      }
    } catch (err) { }
  }

  carregarConversas() {
    const idEmpresa = this.empresaId();
    if (!idEmpresa) {
      this.response.set('⚠ Empresa não identificada no sistema.');
      return;
    }

    this.http.get<{ value: { chats: ChatItem[] } }>(`${this.API_URL}/conversas/${idEmpresa}`)
      .subscribe({
        next: (res) => {
          const dadosTratados = (res.value?.chats || []).map((c, index) => ({
            ...c,
            initials: c.nomeContato ? c.nomeContato.split(' ').map(n => n[0]).join('').substring(0, 2).toUpperCase() : 'CT',
            color: this.colors[index % this.colors.length]
          }));
          this.chats.set(dadosTratados);
          this.chatNotification.setFromChats(dadosTratados);
        },
        error: (err) => {
          this.response.set(`❌ ${extrairMensagemErro(err, 'Erro ao carregar chats ativos.')}`);
        }
      });
  }

  carregarMensagens(contatoId: string) {
    const idEmpresa = this.empresaId();
    if (!idEmpresa) return;

    this.paginaAtual = 0;
    this.temMaisMensagens.set(true);

    this.http.get<{ value: Message[] }>(`${this.API_URL}/mensagens/${idEmpresa}/${contatoId}?pagina=0&tamanho=${this.TAMANHO_PAGINA}`)
      .subscribe({
        next: (res) => {
          const mensagensNormais = this.normalizar(res.value || []);
          this.activeMessages.set(mensagensNormais);
          this.temMaisMensagens.set(mensagensNormais.length === this.TAMANHO_PAGINA);
          this.shouldScrollToBottom = true;
        },
        error: (err) => this.response.set(`❌ ${extrairMensagemErro(err, 'Erro ao buscar histórico de mensagens.')}`)
      });
  }

  // Infinite scroll: chamado quando o usuario rola pro topo da janela de mensagens
  onScrollTop() {
    const el = this.scrollContainer?.nativeElement;
    if (!el || el.scrollTop > 80 || !this.temMaisMensagens() || this.carregandoPagina()) return;

    const idEmpresa = this.empresaId();
    const idContato = this.selectedId();
    if (!idEmpresa || !idContato) return;

    this.carregandoPagina.set(true);
    const proximaPagina = this.paginaAtual + 1;

    this.http.get<{ value: Message[] }>(`${this.API_URL}/mensagens/${idEmpresa}/${idContato}?pagina=${proximaPagina}&tamanho=${this.TAMANHO_PAGINA}`)
      .subscribe({
        next: (res) => {
          const antigas = this.normalizar(res.value || []);
          this.temMaisMensagens.set(antigas.length === this.TAMANHO_PAGINA);
          this.paginaAtual = proximaPagina;

          if (antigas.length > 0) {
            this.shouldRestoreScroll = el.scrollHeight; // restaura a posicao visual apos o prepend
            this.activeMessages.update(msgs => [...antigas, ...msgs]);
          }
          this.carregandoPagina.set(false);
        },
        error: (err) => {
          console.error('Erro ao carregar mensagens antigas', err);
          this.carregandoPagina.set(false);
        }
      });
  }

  private normalizar(mensagens: Message[]): Message[] {
    return mensagens.map(m => ({
      ...m,
      from: m.from === 'recebida' ? 'user' : m.from === 'enviada' ? 'bot' : m.from,
      midiaId: m.midiaId,
      tipoMidia: m.tipoMidia,
      cabecalho: this.cabecalhoDoTemplate(m.template)
    }));
  }

  // Calculado uma vez por mensagem: um objeto novo a cada render faria a mídia recarregar sem parar.
  private cabecalhoDoTemplate(t?: TemplateNoChat | null): CabecalhoMensagem | null {
    if (!t || t.tipoCabecalho === 'NONE') return null;
    const url = t.urlMidiaCabecalho || null;
    return {
      tipo: t.tipoCabecalho,
      texto: t.textoCabecalho,
      url,
      nomeArquivo: url ? decodeURIComponent(url.split('/').pop()?.split('?')[0] || '') : null,
      descricao: t.tipoCabecalho === 'IMAGE' ? 'Imagem do cabeçalho' : null,
    };
  }

  // "[Imagem]", "[Áudio]", "[image]"...: texto que o sistema grava no lugar da mídia, não é legenda.
  private ehMarcadorDeMidia(texto?: string | null): boolean {
    return !texto || /^\[[^\]\n]+\]$/.test(texto.trim());
  }

  legendaDaMidia(m: Message): string {
    if (m.tipoMidia === 'document') {
      const linhas = (m.text || '').split('\n');
      return linhas.slice(1).join('\n').trim();
    }
    return this.ehMarcadorDeMidia(m.text) ? '' : m.text;
  }

  // Documento recebido guarda o nome do arquivo na primeira linha do texto.
  nomeDoDocumento(m: Message): string {
    const primeira = (m.text || '').split('\n')[0]?.trim();
    return this.ehMarcadorDeMidia(primeira) ? 'Documento' : primeira;
  }

  // O endpoint de mídia exige o token JWT (Authorization: Bearer), mas uma tag <img>/<audio>
  // com [src] direto pra URL não consegue mandar esse header -- o navegador faz a requisição
  // sem autenticação e recebe 401, aparecendo como imagem quebrada. Por isso baixamos o
  // arquivo via HttpClient (que já anexa o token pelo interceptor) e criamos uma blob URL
  // local, cacheada por midiaId pra não baixar de novo toda vez que o Angular re-renderiza.
  private mediaBlobUrls = signal<Record<string, string>>({});

  mediaUrl(midiaId?: string): string {
    if (!midiaId) return '';

    const cache = this.mediaBlobUrls();
    if (cache[midiaId]) return cache[midiaId];

    this.carregarMidia(midiaId);
    return '';
  }

  private carregarMidia(midiaId: string) {
    const idEmpresa = this.empresaId();
    if (!idEmpresa) return;

    // Evita disparar o download de novo enquanto a primeira chamada ainda não voltou.
    // O `midiasComFalha` é igualmente importante: sem ele, mídia que falha nunca entra no
    // cache, então cada ciclo de detecção de mudanças chamava mediaUrl() -> carregarMidia()
    // de novo, num laço infinito (~16 requisições por segundo por mídia quebrada), e cada
    // uma dessas fazia o backend bater na Graph API da Meta e queimar o limite de taxa.
    if ((midiaId in this.mediaBlobUrls())
      || this.midiasCarregando.has(midiaId)
      || this.midiasComFalha.has(midiaId)) return;
    this.midiasCarregando.add(midiaId);

    this.http.get(`${this.API_URL}/midia/${midiaId}?empresaId=${idEmpresa}`, { responseType: 'blob' })
      .subscribe({
        next: (blob) => {
          const url = URL.createObjectURL(blob);
          this.mediaBlobUrls.update(map => ({ ...map, [midiaId]: url }));
          this.midiasCarregando.delete(midiaId);
        },
        error: (err) => {
          console.error('Erro ao carregar mídia', midiaId, err);
          this.midiasCarregando.delete(midiaId);
          this.midiasComFalha.add(midiaId);
        }
      });
  }

  private midiasCarregando = new Set<string>();
  private midiasComFalha = new Set<string>();

  // Usado no template pra mostrar um aviso no lugar da mídia que não carregou,
  // em vez de deixar o ícone quebrado sem explicação.
  midiaFalhou(midiaId?: string): boolean {
    return !!midiaId && this.midiasComFalha.has(midiaId);
  }

  // Dispara pelo botão de anexo, envia o arquivo escolhido como mídia pra Meta
  enviarArquivo(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    const tipoMidia: 'image' | 'audio' | 'document' = file.type.startsWith('image/')
      ? 'image'
      : file.type.startsWith('audio/')
        ? 'audio'
        : 'document';

    this.enviarMidia(file, tipoMidia);
    input.value = '';
  }

  // --- GRAVAÇÃO DE ÁUDIO PELO MICROFONE ---
  gravandoAudio = signal(false);
  enviandoMidia = signal(false);
  private mediaRecorder?: MediaRecorder;
  private audioChunks: Blob[] = [];

  async alternarGravacao() {
    if (this.gravandoAudio()) {
      this.mediaRecorder?.stop();
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      this.response.set('❌ Seu navegador não permite gravar áudio.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.audioChunks = [];

      // A Meta so aceita audio/aac, audio/mp4, audio/mpeg, audio/amr ou audio/ogg (opus) --
      // o mimeType padrao do MediaRecorder no Chrome/Edge e audio/webm, que a API rejeita
      // (erro 400 "(#100) Param file must be a file with one of the following types...").
      // Tenta os formatos aceitos na ordem, e so cai pro webm se nenhum estiver disponivel.
      const mimeTypesAceitos = ['audio/mp4', 'audio/aac', 'audio/ogg;codecs=opus', 'audio/ogg'];
      const mimeType = mimeTypesAceitos.find(t => MediaRecorder.isTypeSupported(t)) ?? 'audio/webm';

      // Sem limitar o bitrate, o MediaRecorder grava em qualidade "musica" (ate 128kbps),
      // o que deixa um audio de poucos segundos com varios MB. 32kbps e mais que suficiente
      // pra voz (e o mesmo patamar que o proprio WhatsApp usa nos audios dele).
      this.mediaRecorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 });

      this.mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) this.audioChunks.push(e.data);
      };

      this.mediaRecorder.onstop = () => {
        stream.getTracks().forEach(track => track.stop());
        this.gravandoAudio.set(false);

        if (this.audioChunks.length === 0) return;

        if (mimeType === 'audio/webm') {
          this.response.set('❌ Seu navegador só grava em um formato que o WhatsApp não aceita (webm). Tente pelo Safari/iPhone ou anexe um arquivo de áudio já gravado.');
          return;
        }

        const extensao = mimeType.startsWith('audio/mp4') ? 'm4a' : mimeType.startsWith('audio/aac') ? 'aac' : 'ogg';
        // A Meta so aceita o mimetype "puro" (ex: audio/ogg) no upload de midia -- o
        // parametro ";codecs=opus" e necessario pro MediaRecorder escolher o encoder certo,
        // mas mandado pra Meta no Content-Type faz o upload ser aceito e processado em
        // silencio como falha (a mensagem nunca sai do status "pendente"/nunca chega).
        const mimeTypeBase = mimeType.split(';')[0];
        const blob = new Blob(this.audioChunks, { type: mimeType });
        const arquivo = new File([blob], `audio-${Date.now()}.${extensao}`, { type: mimeTypeBase });
        this.enviarMidia(arquivo, 'audio');
      };

      this.mediaRecorder.start();
      this.gravandoAudio.set(true);

      // Limite de seguranca: para sozinho depois de 3 minutos, pra nao gerar um
      // arquivo gigante (e provavelmente acima do limite de 16MB de audio da Meta)
      // se o usuario esquecer o microfone ligado.
      setTimeout(() => {
        if (this.gravandoAudio()) this.mediaRecorder?.stop();
      }, 3 * 60 * 1000);
    } catch (err) {
      console.error('Erro ao acessar o microfone:', err);
      this.response.set('❌ Não foi possível acessar o microfone. Verifique a permissão do navegador.');
    }
  }

  // Compartilhado entre o anexo de arquivo e a gravação de áudio pelo microfone
  // Limites de tamanho de midia da propria Meta (Cloud API) -- mandar acima disso
  // sempre retorna "(#100) Invalid parameter / Arquivo muito grande", entao vale
  // barrar aqui e mostrar o motivo na hora, sem gastar uma chamada pra Meta.
  private readonly LIMITES_MIDIA_MB: Record<'image' | 'audio' | 'document', number> = {
    image: 5,
    audio: 16,
    document: 100
  };

  private enviarMidia(file: File, tipoMidia: 'image' | 'audio' | 'document') {
    const idContato = this.selectedId();
    const idEmpresa = this.empresaId();
    const chatAtivo = this.selected();

    if (!idContato || !idEmpresa || !chatAtivo) return;

    const limiteMb = this.LIMITES_MIDIA_MB[tipoMidia];
    const tamanhoMb = file.size / (1024 * 1024);
    if (tamanhoMb > limiteMb) {
      this.response.set(`❌ Arquivo muito grande (${tamanhoMb.toFixed(1)}MB). O WhatsApp aceita no máximo ${limiteMb}MB para esse tipo de mídia.`);
      return;
    }

    const previewUrl = URL.createObjectURL(file);

    const formData = new FormData();
    formData.append('arquivo', file);
    formData.append('celular', chatAtivo.telefone);
    formData.append('empresaId', idEmpresa);
    formData.append('contatoId', idContato);
    formData.append('tipoMidia', tipoMidia);
    formData.append('origem', 'Chat Manual');

    this.http.post<any>(`${this.DISPARADOR_URL}/enviar-midia-meta`, formData)
      .subscribe({
        next: (resposta) => {
          const agora = agoraEmBrasilia();
          const timeStr = this.dataHoraDoBalao(agora);
          const wamid = resposta?.value?.wamidMeta || resposta?.value?.wamid || resposta?.wamidMeta || resposta?.wamid;

          this.activeMessages.update(msgs => [
            ...msgs,
            {
              from: 'bot',
              text: `[${tipoMidia}]`,
              time: timeStr,
              wamid,
              status: 'sent',
              tipoMidia,
              previewUrl
            }
          ]);

          this.chats.update(lista =>
            lista.map(c => c.contatoId === idContato
              ? { ...c, ultimaMensagem: `[${tipoMidia}]`, dataUltimaMensagem: agora }
              : c
            )
          );

          this.shouldScrollToBottom = true;
        },
        error: (err) => {
          this.response.set(`❌ Erro ao enviar o arquivo: ${extrairMensagemErro(err, 'Verifique a conexão.')}`);
        }
      });
  }

  filtered = computed(() => {
    const q = this.search().toLowerCase().trim();
    const lista = q
      ? this.chats().filter(c =>
          c.nomeContato?.toLowerCase().includes(q) ||
          c.nomeCliente?.toLowerCase().includes(q) ||
          c.telefone?.includes(q))
      : this.chats();

    // Quem o robô não conseguiu atender sobe pro topo: é a conversa que só anda se uma
    // pessoa entrar, e no meio de dezenas de conversas ela passaria despercebida.
    // O resto mantém a ordem que veio da API (mensagem mais recente primeiro).
    return [...lista].sort((a, b) =>
      Number(b.aguardandoAtendente ?? false) - Number(a.aguardandoAtendente ?? false)
    );
  });

  selected = computed(() => this.chats().find(c => c.contatoId === this.selectedId()) ?? null);
  selectedMessages = computed(() => this.activeMessages());

  select(id: string) {
    this.selectedId.set(id);
    this.carregarMensagens(id);

    this.chats.update(lista =>
      lista.map(c => c.contatoId === id ? { ...c, quantidadeNaoLidas: 0 } : c)
    );
    this.chatNotification.setFromChats(this.chats());

    const idEmpresa = this.empresaId();
    if (idEmpresa) {
      this.http.post(`${this.API_URL}/marcar-como-lida`, { empresaId: idEmpresa, contatoId: id })
        .subscribe({
          next: () => console.log('Conversa marcada como lida no servidor.'),
          error: (err) => console.error('Erro ao marcar conversa como lida:', err)
        });
    }
  }

  // Contexto pro assistente de IA sugerir resposta: as últimas mensagens da conversa
  // aberta, formatadas como um mini-histórico. So texto (mídia vira um marcador
  // simples) -- o Gemini so precisa entender o assunto, não processar a mídia em si.
  contextoParaIa = computed(() => {
    return this.activeMessages()
      .slice(-6)
      .map(m => `${m.from === 'bot' || m.from === 'enviada' ? 'Atendente' : 'Cliente'}: ${m.text || '[mídia]'}`)
      .join('\n');
  });

  aplicarSugestaoIA(texto: string) {
    this.draft.set(texto);
  }

  send() {
    const text = this.draft().trim();
    const idContato = this.selectedId();
    const idEmpresa = this.empresaId();
    const chatAtivo = this.selected();

    if (!text || idContato == null || !idEmpresa || !chatAtivo) return;

    const payload = {
      celular: chatAtivo.telefone,
      template: '',
      textoMensagem: text,
      empresaId: idEmpresa,
      contatoId: idContato,
      origem: 'Chat Manual'
    };

    this.draft.set('');

    this.http.post<any>(`${this.DISPARADOR_URL}/enviar-mensagem-meta`, payload)
      .subscribe({
        next: (resposta) => {
          const agora = agoraEmBrasilia();
          const timeStr = this.dataHoraDoBalao(agora);

          // Captura o wamid retornado pelo envio, usado pra casar com os eventos de
          // status de entrega (sent/delivered/read) que chegam depois via SignalR.
          const wamid = resposta?.value?.wamidMeta || resposta?.value?.wamid || resposta?.wamidMeta || resposta?.wamid;

          this.activeMessages.update(msgs => [
            ...msgs,
            { from: 'bot', text: text, time: timeStr, wamid, status: 'sent' }
          ]);

          // Mensagem manual pelo chat: o backend já marca a conversa como assumida
          // automaticamente quando há um flow ativo, então refletimos isso aqui na hora
          // (sem esperar um novo carregarConversas()) pra não ficar mostrando o selo
          // "🤖 Flow" enquanto o vendedor já está respondendo.
          this.chats.update(lista =>
            lista.map(c => c.contatoId === idContato
              ? {
                  ...c,
                  ultimaMensagem: text,
                  dataUltimaMensagem: agora,
                  ...(c.respondendoPorFlow ? { respondendoPorFlow: false, flowAssumido: true } : {})
                }
              : c
            )
          );

          this.shouldScrollToBottom = true;
        },
        error: (err) => {
          this.response.set(`❌ Erro ao enviar a mensagem: ${extrairMensagemErro(err, 'Verifique a conexão.')}`);
        }
      });
  }

  // Pausa o robô sem precisar mandar mensagem: dá para assumir e ler a conversa com calma
  // antes de responder, em vez de ser obrigado a escrever algo só para travar o bot.
  assumirConversa() {
    const idContato = this.selectedId();
    const idEmpresa = this.empresaId();
    if (!idContato || !idEmpresa) return;

    this.http.post<any>(`${this.API_URL}/assumir`, { empresaId: idEmpresa, contatoId: idContato })
      .subscribe({
        next: (res) => {
          if (res?.assumida === false) {
            this.response.set('Esta conversa não tem um flow ativo para pausar.');
            return;
          }

          this.chats.update(lista =>
            lista.map(c => c.contatoId === idContato
              ? { ...c, respondendoPorFlow: false, flowAssumido: true }
              : c
            )
          );
        },
        error: (err) => {
          this.response.set(`❌ ${extrairMensagemErro(err, 'Erro ao assumir a conversa.')}`);
        }
      });
  }

  // Reativa o flow automático numa conversa que tinha sido assumida manualmente
  devolverAoFlow() {
    const idContato = this.selectedId();
    const idEmpresa = this.empresaId();
    if (!idContato || !idEmpresa) return;

    this.http.post(`${this.API_URL}/devolver-ao-bot`, { empresaId: idEmpresa, contatoId: idContato })
      .subscribe({
        next: () => {
          this.chats.update(lista =>
            lista.map(c => c.contatoId === idContato
              ? { ...c, flowAssumido: false, respondendoPorFlow: true }
              : c
            )
          );
        },
        error: (err) => {
          this.response.set(`❌ ${extrairMensagemErro(err, 'Erro ao devolver a conversa ao flow.')}`);
        }
      });
  }
}
