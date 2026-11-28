import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateIdeaDto } from './idea.dto';

async function errorsFor(title: unknown): Promise<string[]> {
  const dto = plainToInstance(CreateIdeaDto, { title });
  const errors = await validate(dto);
  return errors.map(e => e.property);
}

describe('CreateIdeaDto', () => {
  it('accepte un titre court non vide, comme la PWA', async () => {
    expect(await errorsFor('OK')).toEqual([]);
  });

  it('refuse un titre vide ou fait d\'espaces', async () => {
    expect(await errorsFor('')).toEqual(['title']);
    expect(await errorsFor('   ')).toEqual(['title']);
  });

  it('garde la longueur max de 200', async () => {
    expect(await errorsFor('x'.repeat(201))).toEqual(['title']);
  });

  it('enregistre le titre trimé', () => {
    expect(plainToInstance(CreateIdeaDto, { title: '  Reporterre  ' }).title).toBe('Reporterre');
  });
});
