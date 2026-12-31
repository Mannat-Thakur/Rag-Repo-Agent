import { ai } from '../src/config/gemini.ts';

const pager = await ai.models.list();
for await (const model of pager) {
  if (model.name.includes('flash')) {
    console.log(model.name, model.supportedActions);
  }
}