import { Module } from "@nestjs/common";
import { MarkdownThread } from "./markdown-thread";
import { TextDocuments } from "./text-documents";

/**
 * The stored documents of co-edited texts: the socket's rooms load and save
 * them, and the maintenance queue cleans up after them.
 */
@Module({
  providers: [MarkdownThread, TextDocuments],
  exports: [TextDocuments],
})
export class TextDocumentsModule {}
