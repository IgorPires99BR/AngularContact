import { Component, EventEmitter, Input, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AssistenteIaBotaoComponent } from '../../../shared/assistente-ia/assistente-ia-botao';

export interface Step {
  id: string;
  ordem: number;
  tipoStep: string;
  mensagemPergunta: string;
  variavelSaida?: string;
  gatilhoResposta?: string;
  proximaEtapaId?: string | null;
  ehEtapaInicial?: boolean;
  templateId?: string;

  // Botões de resposta rápida (etapa "Capturar Input") e o segundo caminho da ramificação:
  // quando o cliente toca o Botão 2, o flow salta para proximaEtapaIdB em vez de seguir para
  // a etapa seguinte. A ramificação é guardada pelo Id da etapa de destino e só vira "ordem"
  // na hora de salvar (o backend recria as etapas com Ids novos).
  botao1?: string;
  botao2?: string;
  ordemDestinoB?: number | null;
  proximaEtapaIdB?: string | null;
}

// Editor das etapas de um Flow, extraido do antigo flows.component.ts (que concentrava
// lista + criacao + monitor + etapas num unico componente) pra ficar reutilizavel e a
// tela de builder nao virar outro monolito. Mesmo padrao de decomposicao ja usado pelos
// editores de Template (template-header-editor, template-body-editor etc.).
@Component({
  selector: 'app-flow-etapas-editor',
  standalone: true,
  imports: [CommonModule, FormsModule, AssistenteIaBotaoComponent],
  templateUrl: './flow-etapas-editor.html',
  styleUrls: ['./flow-etapas-editor.css'],
})
export class FlowEtapasEditorComponent {
  @Input() etapas: Step[] = [];
  @Output() etapasChange = new EventEmitter<Step[]>();
  // Contexto opcional pra IA entender o objetivo do flow ao sugerir o texto de uma etapa.
  @Input() flowNome = '';
  @Input() flowDescricao = '';

  stepTypes = [
    { value: 'Mensagem', label: 'Mensagem', chipLabel: '+ Mensagem', icon: '💬', hint: 'O bot envia um texto pro cliente.' },
    { value: 'Capturar Input', label: 'Capturar Input', chipLabel: '+ Capturar Dado', icon: '✍️', hint: 'Espera a resposta do cliente e guarda numa variável.' },
    { value: 'Condição', label: 'Condição', chipLabel: '+ Condição', icon: '🔀', hint: 'Só avança se a resposta bater com o gatilho configurado.' },
    { value: 'Encerrar', label: 'Encerrar', chipLabel: '+ Encerrar Conversa', icon: '🏁', hint: 'Fim do caminho: a conversa é finalizada e nenhuma etapa depois dela roda. A próxima mensagem do cliente começa uma conversa nova.' },
    { value: 'Passar para atendente', label: 'Passar para atendente', chipLabel: '+ Passar p/ Atendente', icon: '🙋', hint: 'Fim do caminho: a conversa fica "aguardando atendente" nos Chats e o bot para de responder. O texto é opcional (ex.: "Já chamo alguém da equipe").' },
  ];

  // Limite da Meta para o título de botão de resposta rápida.
  readonly limiteBotao = 20;

  terminaOFlow(tipo: string) {
    return tipo === 'Encerrar' || tipo === 'Passar para atendente';
  }

  // Etapas que podem receber o Botão 2: qualquer outra, menos a própria.
  destinosPossiveis(step: Step) {
    return this.etapas.filter(e => e.id !== step.id);
  }

  rotuloEtapa(e: Step) {
    const texto = (e.mensagemPergunta || '').replace(/\s+/g, ' ').trim();
    const trecho = texto.length > 40 ? texto.slice(0, 40) + '…' : texto;
    return `${e.ordem}. ${this.stepIcon(e.tipoStep)} ${e.tipoStep}${trecho ? ' — ' + trecho : ''}`;
  }

  // Nome da etapa que vem depois (para onde vai o Botão 1), só para orientar quem edita.
  rotuloSeguinte(step: Step) {
    const idx = this.etapas.findIndex(e => e.id === step.id);
    const seguinte = this.etapas[idx + 1];
    return seguinte ? this.rotuloEtapa(seguinte) : 'nenhuma (o flow termina)';
  }

  addStep(tipo: string = 'Mensagem') {
    const novaEtapa: Step = {
      id: crypto.randomUUID(),
      ordem: this.etapas.length + 1,
      tipoStep: tipo,
      mensagemPergunta: '',
      variavelSaida: '',
      ehEtapaInicial: this.etapas.length === 0,
      gatilhoResposta: 'Avancar',
      proximaEtapaId: null
    };
    this.emitir(this.recalcularCadeia([...this.etapas, novaEtapa]));
  }

  removeStep(stepId: string) {
    this.emitir(this.recalcularCadeia(this.etapas.filter(s => s.id !== stepId)));
  }

  moveStep(stepId: string, direcao: -1 | 1) {
    const etapas = [...this.etapas];
    const idx = etapas.findIndex(s => s.id === stepId);
    const novoIdx = idx + direcao;
    if (idx < 0 || novoIdx < 0 || novoIdx >= etapas.length) return;

    [etapas[idx], etapas[novoIdx]] = [etapas[novoIdx], etapas[idx]];
    this.emitir(this.recalcularCadeia(etapas));
  }

  updateStep(stepId: string, partial: Partial<Step>) {
    this.emitir(this.etapas.map(s => s.id === stepId ? { ...s, ...partial } : s));
  }

  // Sempre que a ordem visual muda (adicionar/remover/mover), refaz a cadeia inteira:
  // ordem sequencial, ehEtapaInicial só na primeira, e proximaEtapaId apontando pra
  // etapa seguinte (o builder hoje só monta flows lineares, sem ramificação).
  private recalcularCadeia(etapas: Step[]): Step[] {
    return etapas.map((s, i) => ({
      ...s,
      ordem: i + 1,
      ehEtapaInicial: i === 0,
      proximaEtapaId: i < etapas.length - 1 ? etapas[i + 1].id : null
    }));
  }

  private emitir(etapas: Step[]) {
    this.etapas = etapas;
    this.etapasChange.emit(etapas);
  }

  // Sem trackBy, o *ngFor dos steps usa a identidade do objeto pra rastrear cada item.
  // updateStep() troca o objeto do step editado por uma cópia nova, então a cada tecla
  // digitada o Angular via um objeto "diferente" naquela posição e destruía/recriava o
  // <textarea> do DOM, tirando o foco e a seleção de dentro dele.
  trackByStepId(_index: number, step: Step) {
    return step.id;
  }

  stepIcon(t: string) {
    return this.stepTypes.find(s => s.value === t)?.icon ?? '💬';
  }

  stepHint(t: string) {
    return this.stepTypes.find(s => s.value === t)?.hint ?? '';
  }

  instrucaoIa(tipoStep: string): string {
    const tipo = tipoStep === 'Capturar Input' ? 'que pede um dado ao cliente (ex: nome, e-mail)' : `do tipo "${tipoStep}"`;
    return `Sugira a mensagem que um bot de atendimento deve enviar numa etapa ${tipo} de um fluxo de conversa automatizado.`;
  }

  contextoIa(step: Step): string {
    const partes: string[] = [];
    if (this.flowNome) partes.push(`Nome do flow: ${this.flowNome}`);
    if (this.flowDescricao) partes.push(`Descrição do flow: ${this.flowDescricao}`);
    if (step.mensagemPergunta) partes.push(`Texto atual da etapa: ${step.mensagemPergunta}`);
    return partes.join('\n');
  }

  stepAccentClass(step: Step) {
    if (step.ehEtapaInicial) return 'step-accent-inicio';
    if (this.terminaOFlow(step.tipoStep)) return 'step-accent-fim';
    return 'step-accent-meio';
  }
}
