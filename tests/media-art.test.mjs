#!/usr/bin/env node
// Cover art lookup tests. No network: fetch is stubbed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createArtworkResolver,
  findITunesArtwork,
  findYouTubeMusicArtwork,
  upgradeITunesArtwork,
  upgradeYouTubeThumbnail,
} from '../media-art.mjs';

function ytFixture(entries) {
  return {
    contents: {
      sectionListRenderer: {
        contents: [{
          musicShelfRenderer: {
            contents: entries.map((entry) => ({
              musicResponsiveListItemRenderer: {
                flexColumns: [
                  { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: entry.title }] } } },
                  { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: entry.kind || 'Song' }, { text: ' • ' }, { text: entry.sub || '' }] } } },
                ],
                thumbnail: {
                  musicThumbnailRenderer: {
                    thumbnail: { thumbnails: [{ url: entry.thumb || 'https://yt3.googleusercontent.com/cover=w120-h120-l90-rj' }] },
                  },
                },
              },
            })),
          },
        }],
      },
    },
  };
}

test('YouTube Music results pick the matching song and upgrade its thumbnail size', () => {
  const data = ytFixture([
    { title: 'Artist', kind: 'Artist', sub: 'fakemink', thumb: 'https://yt3.googleusercontent.com/avatar=w120-h120-l90-rj' },
    { title: 'Music and Me', sub: 'Song • fakemink • Music and Me' },
    { title: 'Music and Me (Live)', sub: 'Song • Cover Band' },
  ]);
  assert.equal(findYouTubeMusicArtwork(data, 'Music and Me', 'fakemink'), 'https://yt3.googleusercontent.com/cover=w400-h400-l90-rj');
  assert.equal(findYouTubeMusicArtwork(data, 'Some Other Song', 'fakemink'), '', 'unrelated tracks must not borrow a cover');
  assert.equal(findYouTubeMusicArtwork(data, 'Music and Me', 'someone else'), '', 'wrong artist match is not accepted');
  assert.equal(findYouTubeMusicArtwork({}, 'Music and Me', 'fakemink'), '');
  assert.equal(upgradeYouTubeThumbnail('http://yt3.googleusercontent.com/x=w120-h120-l90-rj'), '', 'non-https URLs are rejected');
  const single = ytFixture([{ title: 'Queen St', kind: 'Single', sub: 'twentythree • 2025', thumb: 'https://yt3.googleusercontent.com/q=w544-h544-l90-rj' }]);
  assert.equal(findYouTubeMusicArtwork(single, 'Queen St', 'twentythree'), 'https://yt3.googleusercontent.com/q=w400-h400-l90-rj', 'single and album cards supply the cover');
});

test('iTunes results require an exact track title and upgrade artwork to 400px', () => {
  const data = {
    results: [
      { trackName: 'Under Your Skin', artistName: 'fakemink', artworkUrl100: 'https://is1-ssl.mzstatic.com/a/100x100bb.jpg' },
      { trackName: 'Music and Me', artistName: 'fakemink', artworkUrl100: 'https://is1-ssl.mzstatic.com/b/100x100bb.png' },
    ],
  };
  assert.equal(findITunesArtwork(data, 'Music and Me', 'fakemink'), 'https://is1-ssl.mzstatic.com/b/400x400bb.jpg');
  assert.equal(findITunesArtwork(data, 'Unknown', 'fakemink'), '');
  assert.equal(upgradeITunesArtwork('https://is1-ssl.mzstatic.com/b/100x100bb.jpg'), 'https://is1-ssl.mzstatic.com/b/400x400bb.jpg');
});

test('resolver downloads the cover as an inline data URL and caches it', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET' });
    if (url.includes('music.youtube.com')) {
      return new Response(JSON.stringify(ytFixture([{ title: 'Music and Me', sub: 'Song • fakemink' }])), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    if (url.includes('googleusercontent.com')) {
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
        status: 200, headers: { 'content-type': 'image/jpeg; charset=binary', 'content-length': '4' },
      });
    }
    return new Response('missing', { status: 404 });
  };
  const resolver = createArtworkResolver({ fetchImpl });
  const first = await resolver.resolve({ title: 'Music and Me', artist: 'fakemink' });
  assert.equal(first.source, 'YouTube Music');
  assert.match(first.artwork, /^data:image\/jpeg;base64,/);
  assert.equal(calls.length, 2, 'one search plus one image download');
  assert.ok(calls[1].url.endsWith('=w400-h400-l90-rj'), 'downloads the larger square cover');
  const second = await resolver.resolve({ title: 'music and me', artist: 'FAKEMINK' });
  assert.equal(second.artwork, first.artwork);
  assert.equal(calls.length, 2, 'cached lookup must not hit the network again');
  const empty = await resolver.resolve({ title: '   ', artist: 'fakemink' });
  assert.equal(empty.artwork, '');
});

test('resolver falls back to iTunes and skips non-image replies and oversized art', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('music.youtube.com')) {
      return new Response(JSON.stringify(ytFixture([{ title: 'Night Drive', sub: 'Song • Someone' }])), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('googleusercontent.com')) {
      return new Response('<html>not an image</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    }
    if (url.includes('itunes.apple.com')) {
      return new Response(JSON.stringify({ results: [{ trackName: 'Night Drive', artistName: 'Someone', artworkUrl100: 'https://is1-ssl.mzstatic.com/b/100x100bb.jpg' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('mzstatic.com')) {
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/png' } });
    }
    return new Response('', { status: 404 });
  };
  const resolver = createArtworkResolver({ fetchImpl });
  const result = await resolver.resolve({ title: 'Night Drive', artist: 'Someone' });
  assert.equal(result.source, 'iTunes');
  assert.match(result.artwork, /^data:image\/png;base64,/);
  assert.ok(calls.some((url) => url.includes('itunes.apple.com/search')));

  const big = createArtworkResolver({
    fetchImpl: async (url) => {
      if (url.includes('music.youtube.com')) return new Response(JSON.stringify(ytFixture([{ title: 'Big Art', sub: 'Song • Big' }])), { status: 200, headers: { 'content-type': 'application/json' } });
      if (url.includes('googleusercontent.com')) return new Response(new Uint8Array([1]), { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': '99999999' } });
      return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  assert.equal((await big.resolve({ title: 'Big Art', artist: 'Big' })).artwork, '');
});
