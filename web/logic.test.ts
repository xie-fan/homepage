import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeURL, searchBookmarks, moveBookmark, pageSlice, type Bookmark } from './logic.ts';

test('search relevance, OR tags, stable order, pagination and moves', () => {
  const bookmarks: Bookmark[] = [
    { id:'1',title:'工具集合',url:'https://example.com/github',icon:'',tags:['工具'] },
    { id:'2',title:'GitHub',url:'https://github.com',icon:'',tags:['开发','AI'] },
    { id:'3',title:'GitHub 文档',url:'https://docs.github.com',icon:'',tags:['开发'] },
    { id:'4',title:'设计工具',url:'https://figma.com',icon:'',tags:['设计'] },
  ];
  assert.deepEqual(searchBookmarks(bookmarks,'GITHUB',[]).map(b=>b.id),['2','3','1']);
  assert.deepEqual(searchBookmarks(bookmarks,'',['AI','设计']).map(b=>b.id),['2','4']);
  assert.deepEqual(searchBookmarks(bookmarks,'github',['开发']).map(b=>b.id),['2','3']);
  assert.deepEqual(searchBookmarks(bookmarks,'github 文档',[]).map(b=>b.id),['3']);
  assert.deepEqual(searchBookmarks(bookmarks,'不存在',[]),[]);
  assert.deepEqual(pageSlice(bookmarks,1,{columns:2,rows:1}).map(b=>b.id),['3','4']);
  assert.deepEqual(moveBookmark(bookmarks,'1',3).map(b=>b.id),['2','3','4','1']);
  assert.equal(bookmarks[0].id,'1');
  assert.equal(normalizeURL('example.com/a?q=1#part'),'https://example.com/a?q=1#part');
  assert.throws(()=>normalizeURL('javascript:alert(1)'));
  assert.throws(()=>normalizeURL('https://user:password@example.com'));
});
