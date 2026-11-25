import { Component, computed, effect, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { WhatsappFormatPipe } from '../pipes/whatsapp-format.pipe';

// Uma mensagem como o WhatsApp mostra: cabeçalho (texto ou mídia), corpo, rodapé e botões.
// Usado na prévia da tela de Disparos (cores do WhatsApp) e nos templates do chat, que
// herdam a cor do balão da conversa.
export type TipoCabecalhoMensagem = 'NONE' | 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT';
export type TipoBotaoMensagem = 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER' | 'COPY_CODE';

export interface CabecalhoMensagem {
  tipo: TipoCabecalhoMensagem;
  texto?: string | null;
  // Mídia de verdade (link público ou URL local de blob). Sem ela, aparece o espaço reservado.
  url?: string | null;
  nomeArquivo?: string | null;
  // Texto do espaço reservado quando não há url (ex: "QR code do Pix de cada cliente").
  descricao?: string | null;
}

export interface BotaoMensagem {
  tipo: TipoBotaoMensagem;
  texto: string;
  url?: string | null;
  telefone?: string | null;
}

@Component({
  selector: 'app-mensagem-whatsapp',
  standalone: true,
  imports: [CommonModule, WhatsappFormatPipe],
  templateUrl: './mensagem-whatsapp.html',
  styleUrls: ['./mensagem-whatsapp.css'],
})
export class MensagemWhatsappComponent {
  cabecalho = input<CabecalhoMensagem | null>(null);
  corpo = input<string>('');
  rodape = input<string | null>(null);
  botoes = input<BotaoMensagem[]>([]);
  hora = input<string | null>(null);
  // 'whatsapp' = balão branco no fundo do app (como o cliente vê); 'chat' = herda o balão da conversa.
  variante = input<'whatsapp' | 'chat'>('whatsapp');

  midiaComErro = signal(false);

  // Na tela de Disparos o link é digitado: corrigido o link, a mídia tem que tentar carregar de novo.
  private readonly limpaErroAoTrocarMidia = effect(() => {
    this.cabecalho()?.url;
    this.midiaComErro.set(false);
  });

  temCabecalhoDeMidia = computed(() => {
    const tipo = this.cabecalho()?.tipo;
    return tipo === 'IMAGE' || tipo === 'VIDEO' || tipo === 'DOCUMENT';
  });

  // Só http(s) vira link clicável: a url pode vir do payload gravado ou do que foi digitado na tela.
  linkSeguro(url?: string | null): string | null {
    if (!url) return null;
    return /^https?:\/\//i.test(url.trim()) ? url.trim() : null;
  }

  // blob: é a mídia baixada pelo proxy do chat; http(s) é o link público do cabeçalho.
  midiaExibivel(url?: string | null): string | null {
    if (!url) return null;
    const limpa = url.trim();
    return /^(https?:|blob:)/i.test(limpa) ? limpa : null;
  }

  iconeBotao(tipo: TipoBotaoMensagem): string {
    switch (tipo) {
      case 'URL': return '🔗';
      case 'PHONE_NUMBER': return '📞';
      case 'COPY_CODE': return '📋';
      default: return '↩';
    }
  }
}
