import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rankTools} from '../src/search.mjs';
const items=[
 {tool:{name:'misc__archive',description:'Store old weather results'}},
 {tool:{name:'forecast__getWeather',description:'Current conditions and forecasts',inputSchema:{properties:{city:{}}}}},
 {tool:{name:'maps__route',description:'Get directions between locations'}},
 {tool:{name:'files__read',description:'Read document contents'}},
 {tool:{name:'maps__place',description:'Find places'}}
];
const names=q=>rankTools(items,q).map(e=>e.tool.name);
test('name relevance beats incidental description',()=>assert.equal(names('weather')[0],'forecast__getWeather'));
test('Chinese alias and concatenated intent',()=>{assert.equal(names('查询天气')[0],'forecast__getWeather');assert.equal(names('地图导航')[0],'maps__route');});
test('one-edit typo and camel-case names',()=>assert.equal(names('waether')[0],'forecast__getWeather'));
test('unknown query and deterministic ties',()=>{assert.deepEqual(names('quantumchromodynamics'),[]);assert.deepEqual(names(''),items.map(x=>x.tool.name).sort());});
test('limit, schema properties and exact name',()=>{assert.equal(rankTools(items,'map',1).length,1);assert.equal(names('city')[0],'forecast__getWeather');assert.equal(names('maps__place')[0],'maps__place');});

test('typo tolerance rejects two edits including trailing insertion',()=>{const entries=[{tool:{name:'abcd'}}];assert.equal(rankTools(entries,'abxcd').length,1);assert.equal(rankTools(entries,'abxdz').length,0);assert.equal(rankTools([{tool:{name:'abcde'}}],'abce').length,1);assert.equal(rankTools([{tool:{name:'abcde'}}],'abxd').length,0);});
test('acronym boundaries support exact token discovery',()=>{const entries=[{tool:{name:'fetchHTTPStatus'}},{tool:{name:'status_archive'}}];assert.equal(rankTools(entries,'http status')[0].tool.name,'fetchHTTPStatus');});
