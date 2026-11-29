import assert from 'node:assert/strict';
import { marked } from 'marked';
import { markdownStats } from './markdown-stats.mjs';
import { serializeMdTrace } from './trace-markdown.mjs';
const stats=doc=>markdownStats(doc,source=>marked.lexer(source,{gfm:true}));
const cases=[
 ['',0,'0 min'],
 ['# Hola',1,'1 s'],
 ['hola '.repeat(100),100,'30 s'],
 ['hola '.repeat(200),200,'1 min'],
 ['hola '.repeat(400),400,'2 min'],
 ['# Hola **mundo**\n\n[mi sitio](https://example.com/path)',4],
 ['Hola\n\n~~~js\nconst x = 42;\n~~~\n\nAdiós',2],
 ['Hola\n\n```js\nconst x = 42;\n```\n\nAdiós',2],
 ['Hola\n\n    const x = 42;\n\nAdiós',2],
 ['---\nname: example\n---\nHola',1],
 ['| Nombre |\n| --- |\n| Una prueba |\n\n- [x] Otra tarea',5],
 ['> [!NOTE]\n> Hola mundo',2],
 ['ni&ntilde;o café co-operar',3],
 ['https://example.com/path',0],
 [serializeMdTrace({id:'test',title:'Editar archivo',description:'Tres palabras nuevas',code:'const no contar',open:false}),5],
 [serializeMdTrace({id:'test',title:'Editar archivo',description:'Tres palabras nuevas',code:'const no contar',open:true}),5],
];
for(const [doc,words,reading] of cases){
 const result=stats(doc);
 assert.equal(result.words,words,JSON.stringify(doc));
 if(reading!==undefined)assert.equal(result.reading,reading);
}
console.log('Markdown word count: '+cases.length+' lexer integration cases passed.');
