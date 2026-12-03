import { Injectable, NgZone, inject } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';

import { TITULOS_AVISO, tipoDoAviso } from './avisos-tipo';

// Todas as telas mostram o retorno das ações numa caixa ".payload-display" com o texto
// cru. Este serviço observa a página e dá a cada caixa a cor, o título e o papel de
// acessibilidade do tipo dela. Quando chega um resultado novo fora da área visível, a
// página rola até ele, porque o botão costuma ficar no fim de formulários longos.
// Só rola e destaca depois que a pessoa mexeu na tela: mensagens do carregamento
// ("✅ 6 contatos encontrados") não podem arrastar a página ao abrir.
// Assim as 14 telas ganham o aviso novo sem alterar cada template.
// Tudo roda fora da zona do Angular: o serviço só mexe em classes e atributos, e se o
// observador rodasse dentro dela, cada mudança no DOM dispararia uma nova detecção de
// mudanças. Telas que recriam elementos a cada detecção (ex.: botões dos modelos em
// /templates) entravam num ciclo infinito e congelavam a aba.
@Injectable({ providedIn: 'root' })
export class AvisosVisuaisService {
  private observador?: MutationObserver;
  private ultimoTexto = new WeakMap<HTMLElement, string>();
  private agendado = false;
  private interagiu = false;
  private readonly router = inject(Router);
  private readonly zone = inject(NgZone);

  iniciar(): void {
    if (this.observador || typeof MutationObserver === 'undefined') return;
    this.router.events.subscribe(e => { if (e instanceof NavigationEnd) this.interagiu = false; });
    this.zone.runOutsideAngular(() => {
      const marcar = () => (this.interagiu = true);
      document.addEventListener('pointerdown', marcar, true);
      document.addEventListener('keydown', marcar, true);
      this.observador = new MutationObserver(() => this.agendar());
      this.observador.observe(document.body, { childList: true, subtree: true, characterData: true });
      this.agendar();
    });
  }

  private agendar(): void {
    if (this.agendado) return;
    this.agendado = true;
    requestAnimationFrame(() => {
      this.agendado = false;
      document.querySelectorAll<HTMLElement>('.payload-display').forEach(el => this.classificar(el));
    });
  }

  private classificar(el: HTMLElement): void {
    const texto = (el.textContent || '').trim();
    if (this.ultimoTexto.get(el) === texto) return;
    const primeiraVez = !this.ultimoTexto.has(el);
    this.ultimoTexto.set(el, texto);

    const tipo = tipoDoAviso(texto);
    el.classList.remove('aviso-sucesso', 'aviso-erro', 'aviso-alerta', 'aviso-carregando', 'aviso-info', 'aviso-novo');
    el.classList.add('aviso', `aviso-${tipo}`);
    el.dataset['avisoTitulo'] = TITULOS_AVISO[tipo];
    el.setAttribute('role', tipo === 'erro' || tipo === 'alerta' ? 'alert' : 'status');

    if (!texto || tipo === 'carregando' || !this.interagiu) return;
    // Força o reinício da animação de entrada quando o texto muda na mesma caixa.
    void el.offsetWidth;
    el.classList.add('aviso-novo');
    if (primeiraVez || tipo !== 'info') this.trazerParaAVista(el);
  }

  private trazerParaAVista(el: HTMLElement): void {
    const r = el.getBoundingClientRect();
    const topbar = 64;
    if (r.top < topbar || r.bottom > window.innerHeight) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
}
