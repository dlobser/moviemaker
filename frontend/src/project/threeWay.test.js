import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeEdits } from './threeWay.js';

const doc = () => ({ videoModel: 'a', media: { m1: { id: 'm1' } }, scenes: [{ id: 's', name: 'One', shots: [{ id: '1', name: 'A', notes: '' }, { id: '2', name: 'B' }, { id: '3', name: 'C' }] }] });
const names = (state) => state.scenes[0].shots.map(shot => shot.name);

test('edits to different fields of one shot both survive', () => {
  const [mine, theirs] = [doc(), doc()];
  mine.scenes[0].shots[0].notes = 'typed here';
  theirs.scenes[0].shots[0].name = 'renamed there';
  theirs.media.m2 = { id: 'm2' };
  const out = mergeEdits(doc(), mine, theirs);
  assert.deepEqual(out.scenes[0].shots[0], { id: '1', name: 'renamed there', notes: 'typed here' });
  assert.ok(out.media.m2);
});

test('the same field changed twice keeps what this window has', () => {
  const [mine, theirs] = [doc(), doc()];
  mine.videoModel = 'mine';
  theirs.videoModel = 'theirs';
  assert.equal(mergeEdits(doc(), mine, theirs).videoModel, 'mine');
});

test('a shot added there lands where it was put, beside one added here', () => {
  const [mine, theirs] = [doc(), doc()];
  mine.scenes[0].shots.push({ id: '9', name: 'Mine' });
  theirs.scenes[0].shots.splice(1, 0, { id: '8', name: 'Theirs' });
  assert.deepEqual(names(mergeEdits(doc(), mine, theirs)), ['A', 'Theirs', 'B', 'C', 'Mine']);
});

test('a deletion holds unless the other side edited the shot', () => {
  const [mine, theirs] = [doc(), doc()];
  mine.scenes[0].shots.splice(1, 1);
  assert.deepEqual(names(mergeEdits(doc(), mine, theirs)), ['A', 'C']);
  theirs.scenes[0].shots[1].name = 'B edited';
  assert.deepEqual(names(mergeEdits(doc(), mine, theirs)), ['A', 'B edited', 'C']);
});

test('a reorder on one side keeps an edit from the other', () => {
  const [mine, theirs] = [doc(), doc()];
  mine.scenes[0].shots.reverse();
  theirs.scenes[0].shots[0].name = 'A2';
  assert.deepEqual(names(mergeEdits(doc(), mine, theirs)), ['C', 'B', 'A2']);
});
