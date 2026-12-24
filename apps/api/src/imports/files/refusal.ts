/**
 * Why an author's files can't be read, in words for the author. The readers
 * run in a thread of their own (read-files.ts), without NestJS.
 */
export class FileRefusal extends Error {}
