import { tipoDoAviso, tituloDoAviso } from './avisos-tipo';

describe('tipoDoAviso', () => {
  it('reconhece sucesso, erro, alerta e carregamento pelo emoji do começo', () => {
    expect(tipoDoAviso('✅ Empresa cadastrada!')).toBe('sucesso');
    expect(tipoDoAviso('  🎉 Pronto')).toBe('sucesso');
    expect(tipoDoAviso('❌ Razão social e CNPJ são obrigatórios.')).toBe('erro');
    expect(tipoDoAviso('⚠️ O número já está em uso')).toBe('alerta');
    expect(tipoDoAviso('⏳ Sincronizando fluxo...')).toBe('carregando');
  });

  it('cai em info quando não há emoji conhecido no começo', () => {
    expect(tipoDoAviso('Texto qualquer ✅')).toBe('info');
    expect(tipoDoAviso('')).toBe('info');
  });

  it('dá um título claro para cada tipo', () => {
    expect(tituloDoAviso('sucesso')).toBe('Concluído');
    expect(tituloDoAviso('erro')).toBe('Não deu certo');
  });
});
