import { Component, signal, inject, OnInit, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { AuthService } from '../../core/services/auth';
import { environment } from '../../../environments/environment';
import { isEmailValido } from '../../shared/utils/validators';
import { extrairMensagemErro } from '../../core/utils/erro-api.util';

interface Contato {
  id?: string;
  usuarioId: string;
  empresaId?: string;
  telefone: string;
  // Segundo numero do mesmo contato (ex: dois socios): o backend dispara para os dois, mas
  // gera uma cobranca so.
  telefone2?: string | null;
  nomeContato?: string;
  email?: string;
  dataCriacao?: string;
  // Preenchido so quando o contato chegou por um anuncio Click-to-WhatsApp -- null pra quem
  // foi cadastrado manualmente ou escreveu organicamente.
  origemAnuncio?: string | null;
  origemData?: string | null;
  // Dados financeiros -- so preenchidos por quem revende a plataforma pros proprios
  // clientes de cobranca (ex: Sebrecon); pra maioria das empresas ficam vazios.
  nomeCliente?: string | null;
  // Opcional: sem ele o Pix sai no cliente padrao da empresa (CNPJ da subconta Asaas).
  cpfCnpj?: string | null;
  diaVencimento?: number | null;
  taxaJuros?: number | null;
  taxaJurosMensal?: number | null;
  valorFatura?: number | null;
  // Excluir contato com historico (disparo, conversa, cobranca) so o inativa: ele sai da lista
  // principal e aparece em "Inativos", de onde pode ser reativado.
  ativo?: boolean;
  dataInativacao?: string | null;
  // Cobranças ativas vencidas e não pagas. ValorEmAtraso já vem com multa e juros de hoje.
  cobrancasEmAtraso?: number;
  valorEmAtraso?: number | null;
  vencimentoMaisAntigoEmAtraso?: string | null;
}

@Component({
  selector: 'app-contatos',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './contatos.component.html',
  styleUrls: ['../shared-crud.css', './contatos.component.css'],
})
export class ContatosComponent implements OnInit {
  private http = inject(HttpClient);
  private authService = inject(AuthService);

  private userId = this.authService.usuarioIdSignal;
  private empresaId = this.authService.empresaIdSignal;

  private readonly API_URL = `${environment.apiUrl}/contato`;

  form = signal(this.formVazio());

  // Dados de cobrança começam vazios: antes vinham preenchidos com 20 / 2% / R$ 405 e todo
  // contato parecia pronto para cobrar com um valor que ninguém digitou. Agora são opcionais no
  // cadastro e exigidos só para gerar o Pix no Asaas (o backend barra lá).
  private formVazio() {
    return {
      nomeContato: '',
      telefone: '',
      telefone2: '',
      email: '',
      nomeCliente: '',
      cpfCnpj: '',
      diaVencimento: null as number | null,
      taxaJuros: null as number | null,
      taxaJurosMensal: null as number | null,
      valorFatura: null as number | null,
    };
  }

  // Mesma regra do PreparadorCobrancaPix.FaltaDadoDeCobranca no backend. Só avisa: o contato
  // salva igual. Formulário todo vazio (contato sem cobrança) não é aviso, é o caso normal.
  faltaParaCobrar = computed(() => {
    const f = this.form();
    const vazio = (v: unknown) => v === null || v === undefined || v === '';
    const campos: [unknown, string][] = [
      [f.valorFatura, 'valor da fatura'],
      [f.diaVencimento, 'dia de vencimento'],
      [f.taxaJuros, 'taxa de juros (multa)'],
      [f.taxaJurosMensal, 'juros ao mês'],
    ];
    const faltando = campos.filter(([v]) => vazio(v)).map(([, nome]) => nome);
    if (faltando.length === 0 || faltando.length === campos.length) return '';
    return faltando.join(', ');
  });

  search = signal('');
  editingId = signal<string | null>(null);
  response = signal('');
  contatos = signal<Contato[]>([]);
  mostrandoInativos = signal(false);

  apenasEmAtraso = signal(false);
  totalEmAtraso = computed(() => this.contatos().filter(c => (c.cobrancasEmAtraso ?? 0) > 0).length);

  contatosFiltrados = computed(() => {
    const termo = this.search().toLowerCase().trim();
    const base = this.apenasEmAtraso()
      ? this.contatos().filter(c => (c.cobrancasEmAtraso ?? 0) > 0)
      : this.contatos();
    if (!termo) return base;
    return base.filter(c =>
      (c.nomeContato && c.nomeContato.toLowerCase().includes(termo)) ||
      (c.nomeCliente && c.nomeCliente.toLowerCase().includes(termo)) ||
      c.telefone.toLowerCase().includes(termo) ||
      (c.telefone2 && c.telefone2.includes(termo)) ||
      (c.email && c.email.toLowerCase().includes(termo))
    );
  });

  ngOnInit() {
    this.buscar();
  }

  update(field: string, value: string | number | null) {
    this.form.set({ ...this.form(), [field]: value });
  }

  // Aceita só dígitos (formato E.164: DDI+DDD+número, até 15 dígitos). Escreve
  // direto no elemento pra não depender do timing do change detection do Angular.
  updateSomenteNumeros(field: string, input: HTMLInputElement, maxDigitos: number) {
    const apenasDigitos = input.value.replace(/\D/g, '').slice(0, maxDigitos);
    input.value = apenasDigitos;
    this.form.set({ ...this.form(), [field]: apenasDigitos });
  }

  buscar() {
    const id = this.userId();
    if (!id) {
      this.response.set('⚠ Usuário não identificado no sistema.');
      return;
    }

    const inativos = this.mostrandoInativos();
    this.http.get<Contato[]>(`${this.API_URL}/obter-por-usuario/${id}`, { params: inativos ? { inativos: 'true' } : {} })
      .subscribe({
        next: (res) => {
          this.contatos.set(res);
          const rotulo = inativos ? 'contatos inativos' : 'contatos';
          this.response.set(res.length > 0 ? `✅ ${res.length} ${rotulo} encontrados` : `⚠ Nenhum ${inativos ? 'contato inativo' : 'contato'}.`);
        },
        error: (err) => {
          this.response.set(`❌ ${extrairMensagemErro(err, 'Erro na requisição. Verifique o console.')}`);
        }
      });
  }

  incluir() {
    const f = this.form();
    const currentUserId = this.userId();

    if (!f.telefone || f.telefone.length < 10) {
      this.response.set('❌ Telefone inválido. Informe DDI + DDD + número (mínimo 10 dígitos).');
      return;
    }

    if (f.telefone2 && f.telefone2.length < 10) {
      this.response.set('❌ Telefone 2 inválido. Informe DDI + DDD + número (mínimo 10 dígitos) ou deixe em branco.');
      return;
    }

    if (f.telefone2 && f.telefone2 === f.telefone) {
      this.response.set('❌ O telefone 2 não pode ser igual ao telefone principal.');
      return;
    }

    if (f.email && !isEmailValido(f.email)) {
      this.response.set('❌ E-mail inválido.');
      return;
    }

    if (!currentUserId) {
      this.response.set('❌ Sessão expirada. Faça login novamente.');
      return;
    }

    // O EmpresaAccessFilter (guarda multi-tenant global) exige que qualquer propriedade
    // "empresaId" no corpo bata com a empresa do token -- sem mandar a propria aqui, o
    // campo ficava com o default (Guid.Empty) e a requisicao era negada com 403.
    const payload: Contato = {
      ...f,
      usuarioId: currentUserId,
      empresaId: this.empresaId() || undefined,
    };

    const request = this.editingId()
      ? this.http.put(`${this.API_URL}/alterar`, { id: this.editingId(), ...payload })
      : this.http.post(`${this.API_URL}/incluir`, payload);

    request.subscribe({
      next: () => {
        this.response.set('✅ Operação realizada!');
        this.cancelarEdicao();
        this.buscar();
      },
      error: (err) => this.response.set(`❌ Erro: ${extrairMensagemErro(err)}`)
    });
  }

  // PROCESSAMENTO NATIVO DE ARQUIVO CSV (Sem módulos extras)
  importarCsv(event: any) {
    const target = event.target as HTMLInputElement;
    if (!target.files || target.files.length === 0) return;

    const currentUserId = this.userId();
    const currentEmpresaId = this.empresaId();

    if (!currentUserId) {
      this.response.set('❌ Sessão inválida para importação.');
      return;
    }

    this.response.set('⏳ Lendo arquivo CSV...');
    const file = target.files[0];
    const reader = new FileReader();

    reader.onload = (e: any) => {
      try {
        const text = e.target.result as string;

        // Divide o arquivo por quebras de linha (suporta \n e \r\n)
        const lines = text.split(/\r?\n/);
        const contatosMapeados: any[] = [];

        lines.forEach((line: string) => {
          if (!line.trim()) return;

          // Divide a linha aceitando ponto e vírgula (padrão PT-BR) ou vírgula (padrão EN)
          const columns = line.split(/[;,]/);

          // Remove aspas que o Excel costuma colocar em volta das strings
          const telefone = columns[0]?.replace(/["']/g, '').trim();
          const nome = columns[1]?.replace(/["']/g, '').trim() || null;

          // Validação: Ignora cabeçalhos ("telefone", "nome") ou registros sem número válido
          if (!telefone || isNaN(Number(telefone.replace(/[+\-\s()]/g, ''))) || telefone.toLowerCase() === 'telefone') {
            return;
          }

          contatosMapeados.push({
            nome: nome,
            telefone: telefone
          });
        });

        if (contatosMapeados.length === 0) {
          this.response.set('❌ Nenhum contato válido encontrado no arquivo CSV.');
          target.value = '';
          return;
        }

        // Monta o payload conforme a estrutura do seu Backend (CriaContatoEmLoteCommand)
        const payload = {
          idEmpresa: currentEmpresaId || '00000000-0000-0000-0000-000000000000',
          usuarioId: currentUserId,
          contatos: contatosMapeados
        };

        this.response.set(`⏳ Enviando ${contatosMapeados.length} contatos ao servidor...`);

        this.http.post(`${this.API_URL}/incluir-em-lote`, payload).subscribe({
          next: () => {
            this.response.set(`✅ Sucesso! ${contatosMapeados.length} contatos importados.`);
            this.buscar(); // Atualiza o grid da tela
            target.value = ''; // Reseta o input file
          },
          error: (err) => {
            this.response.set(`❌ Falha na api: ${extrairMensagemErro(err, 'Erro ao salvar o lote.')}`);
            target.value = '';
          }
        });

      } catch (err) {
        console.error(err);
        this.response.set('❌ Falha ao processar as linhas do arquivo CSV.');
        target.value = '';
      }
    };

    // Lê explicitamente como UTF-8 para não quebrar acentuações dos nomes
    reader.readAsText(file, 'UTF-8');
  }

  prepararEdicao(c: Contato) {
    this.editingId.set(c.id!);
    this.form.set({
      nomeContato: c.nomeContato || '',
      telefone: c.telefone,
      telefone2: c.telefone2 || '',
      email: c.email || '',
      nomeCliente: c.nomeCliente || '',
      cpfCnpj: c.cpfCnpj || '',
      diaVencimento: c.diaVencimento ?? null,
      taxaJuros: c.taxaJuros ?? null,
      taxaJurosMensal: c.taxaJurosMensal ?? null,
      valorFatura: c.valorFatura ?? null,
    });
  }

  cancelarEdicao() {
    this.editingId.set(null);
    this.form.set(this.formVazio());
  }

  excluir(id: string) {
    if (!confirm('Deseja excluir este contato?')) return;

    this.http.delete<{ inativado?: boolean }>(`${this.API_URL}/excluir/${id}`).subscribe({
      next: (res) => {
        this.contatos.update(lista => lista.filter(c => c.id !== id));
        this.response.set(res?.inativado
          ? '✅ Contato inativado: já tinha mensagens, que continuam guardadas. Para trazê-lo de volta, use "Ver inativos".'
          : '✅ Contato excluído.');
      },
      error: (err) => this.response.set(`❌ Erro ao excluir: ${extrairMensagemErro(err)}`)
    });
  }

  alternarInativos() {
    this.mostrandoInativos.update(v => !v);
    this.search.set('');
    this.apenasEmAtraso.set(false);
    this.cancelarEdicao();
    this.buscar();
  }

  // Reativar dispara de novo o momento "ao cadastrar contato" dos templates, como um cadastro novo.
  reativar(id: string) {
    if (!confirm('Reativar este contato? As mensagens automáticas de cadastro serão enviadas de novo.')) return;

    this.http.put(`${this.API_URL}/reativar/${id}`, {}).subscribe({
      next: () => {
        this.contatos.update(lista => lista.filter(c => c.id !== id));
        this.response.set('✅ Contato reativado.');
      },
      error: (err) => this.response.set(`❌ Erro ao reativar: ${extrairMensagemErro(err)}`)
    });
  }
}
