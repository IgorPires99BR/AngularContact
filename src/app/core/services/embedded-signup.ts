import { Injectable } from '@angular/core';

declare var FB: any;

export interface ResultadoEmbeddedSignup {
  code: string;
  // Vêm do evento "message" que o popup da Meta manda (WA_EMBEDDED_SIGNUP). Podem chegar
  // nulos se o evento se perder; o backend descobre o número pelo WABA quando dá.
  phoneNumberId: string | null;
  wabaId: string | null;
}

// Configuração "Contact cadastro" em developers.facebook.com > WhatsApp > Embedded Signup.
// Ela define as permissões e as telas do popup; precisa estar na versão atual (v4) do
// Embedded Signup -- a v2/v3 foi descontinuada pela Meta em 15/10/2026.
const CONFIG_ID_EMBEDDED_SIGNUP = '2444573049378034';

// O callback do FB.login (que traz o "code") e o evento com phone_number_id/waba_id chegam
// separados e sem ordem garantida. Esperamos o evento um pouco antes de seguir sem ele.
const ESPERA_EVENTO_MS = 4000;

// Fluxo do botão "Conectar ao WhatsApp", compartilhado pelas telas de Empresas e Números.
@Injectable({ providedIn: 'root' })
export class EmbeddedSignupService {

  // Rejeita com Error cuja mensagem já é para o usuário (cancelamento, erro da Meta, SDK ausente).
  conectar(): Promise<ResultadoEmbeddedSignup> {
    return new Promise((resolve, reject) => {
      if (typeof FB === 'undefined') {
        reject(new Error('O SDK da Meta não carregou. Recarregue a página e tente de novo (bloqueadores de anúncio costumam impedir o carregamento).'));
        return;
      }

      let finalizado: { phoneNumberId: string | null; wabaId: string | null } | null = null;
      let falha: string | null = null;

      const ouvinte = (event: MessageEvent) => {
        // www.facebook.com ou web.facebook.com, conforme o navegador do usuário.
        if (!event.origin.endsWith('facebook.com')) return;
        try {
          const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
          if (data?.type !== 'WA_EMBEDDED_SIGNUP') return;

          if (data.event === 'CANCEL') {
            const etapa = data.data?.current_step;
            falha = etapa
              ? `Conexão com a Meta cancelada na etapa "${etapa}".`
              : 'Conexão com a Meta cancelada.';
          } else if (data.event === 'ERROR') {
            falha = `A Meta informou um erro: ${data.data?.error_message || 'erro sem descrição'}.`;
          } else if (typeof data.event === 'string' && data.event.startsWith('FINISH')) {
            finalizado = {
              phoneNumberId: data.data?.phone_number_id ?? null,
              wabaId: data.data?.waba_id ?? null,
            };
          }
        } catch {
          // Mensagens de outros scripts da Meta (pixel, SDK) não são JSON deste fluxo.
        }
      };

      const encerrar = () => window.removeEventListener('message', ouvinte);
      window.addEventListener('message', ouvinte);

      // O SDK recusa callback async ("Expression is of type asyncfunction"), por isso o .then.
      FB.login((resposta: any) => {
        const code: string | undefined = resposta?.authResponse?.code;

        this.aguardar(() => finalizado !== null || falha !== null, code ? ESPERA_EVENTO_MS : 800).then(() => {
          encerrar();
          if (!code) {
            reject(new Error(falha ?? 'Conexão com a Meta cancelada ou sem código de autorização.'));
            return;
          }
          resolve({
            code,
            phoneNumberId: finalizado?.phoneNumberId ?? null,
            wabaId: finalizado?.wabaId ?? null,
          });
        });
      }, {
        config_id: CONFIG_ID_EMBEDDED_SIGNUP,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {} },
      });
    });
  }

  // PIN da verificação em duas etapas, exigido pela Meta para registrar o número.
  pedirPin(): string | null {
    const pin = prompt(
      'Defina um PIN de 6 dígitos para o número (verificação em duas etapas do WhatsApp).\n' +
      'Se o número já tinha um PIN, use o mesmo. Guarde-o: ele é pedido para trocar o nome exibido.'
    );
    if (pin === null) return null;
    return pin.trim();
  }

  private aguardar(condicao: () => boolean, limiteMs: number): Promise<void> {
    return new Promise(resolve => {
      const inicio = Date.now();
      const checar = () => {
        if (condicao() || Date.now() - inicio >= limiteMs) resolve();
        else setTimeout(checar, 100);
      };
      checar();
    });
  }
}
