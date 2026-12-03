/// <reference types="bun-types" />
import { describe, expect, test } from 'bun:test'
import { classifyAttachment, CATEGORY_LABEL, MEDIA_CATEGORIES } from './classify'

describe('classifyAttachment', () => {
  test('splits photos, GIFs and stickers', () => {
    expect(classifyAttachment({ type: 'image', mediaName: 'IMG_1.jpg' })).toBe('photos')
    expect(classifyAttachment({ type: 'gif', mediaName: 'funny.gif' })).toBe('gifs')
    expect(classifyAttachment({ type: 'sticker', mediaName: 'sticker.webp' })).toBe('stickers')
  })

  test('separates voice notes from other audio', () => {
    expect(classifyAttachment({ type: 'audio', mediaName: 'voice.opus' })).toBe('voice')
    expect(classifyAttachment({ type: 'audio', mediaName: 'song.mp3' })).toBe('audio')
    expect(classifyAttachment({ type: 'audio', mediaName: null })).toBe('voice')
  })

  test('classifies videos including webm', () => {
    expect(classifyAttachment({ type: 'video', mediaName: 'clip.mp4' })).toBe('videos')
    expect(classifyAttachment({ type: 'image', mediaName: 'clip.webm' })).toBe('videos')
  })

  test('documents, links, locations and contacts', () => {
    expect(classifyAttachment({ type: 'document', mediaName: 'notes.pdf' })).toBe('documents')
    expect(classifyAttachment({ type: 'text', body: 'https://example.com' })).toBe('links')
    expect(classifyAttachment({ type: 'location', body: 'Location: Home' })).toBe('locations')
    expect(classifyAttachment({ type: 'contact', body: 'Contact: Ali' })).toBe('contacts')
    expect(classifyAttachment({ type: 'text', mediaName: 'card.vcf' })).toBe('contacts')
  })

  test('unknown and empty items fall back to other', () => {
    expect(classifyAttachment({})).toBe('other')
    expect(classifyAttachment({ type: 'text', mediaName: 'mystery.xyz' })).toBe('other')
  })

  test('every category has a label', () => {
    for (const c of MEDIA_CATEGORIES) expect(CATEGORY_LABEL[c]).toBeTruthy()
  })
})
