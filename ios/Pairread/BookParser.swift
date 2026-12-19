import Foundation
import PDFKit
import ZIPFoundation

enum BookParser {
    static func parse(url: URL) throws -> ParsedBookDraft {
        let accessed = url.startAccessingSecurityScopedResource()
        defer { if accessed { url.stopAccessingSecurityScopedResource() } }

        let name = url.lastPathComponent
        let type = fileType(name)
        var title = Sentences.guessTitle(from: name)
        var paragraphs: [Paragraph]

        switch type {
        case .epub:
            let parsed = try parseEpub(url: url, fallbackTitle: title)
            title = parsed.title
            paragraphs = parsed.paragraphs
        case .pdf:
            let parsed = try parsePdf(url: url, fallbackTitle: title)
            title = parsed.title
            paragraphs = parsed.paragraphs
        case .txt, .md:
            let text = try String(contentsOf: url, encoding: .utf8)
            paragraphs = Sentences.paragraphs(from: text)
        }

        if paragraphs.isEmpty {
            throw NSError(domain: "Pairread", code: 1, userInfo: [NSLocalizedDescriptionKey: "No readable text found in that file."])
        }
        if paragraphs.count > 8000 {
            paragraphs = Array(paragraphs.prefix(8000))
        }
        let sample = LanguageDetect.sample(from: paragraphs)
        return ParsedBookDraft(
            title: title,
            fileName: name,
            fileType: type,
            paragraphs: paragraphs,
            detection: LanguageDetect.detect(sample),
            preview: String(sample.trimmingCharacters(in: .whitespacesAndNewlines).prefix(280))
        )
    }

    static func fileType(_ name: String) -> BookFileType {
        let lower = name.lowercased()
        if lower.hasSuffix(".epub") { return .epub }
        if lower.hasSuffix(".pdf") { return .pdf }
        if lower.hasSuffix(".md") { return .md }
        return .txt
    }

    private static func parsePdf(url: URL, fallbackTitle: String) throws -> (title: String, paragraphs: [Paragraph]) {
        guard let doc = PDFDocument(url: url) else {
            throw NSError(domain: "Pairread", code: 2, userInfo: [NSLocalizedDescriptionKey: "Could not open that PDF."])
        }
        let title = (doc.documentAttributes?[PDFDocumentAttribute.titleAttribute] as? String)?
            .trimmingCharacters(in: .whitespacesAndNewlines)
        var pages: [String] = []
        for i in 0..<doc.pageCount {
            guard let page = doc.page(at: i), let raw = page.string else { continue }
            pages.append(raw)
        }
        var joined = pages.joined(separator: "\n\n")
        joined = joined.replacingOccurrences(of: "(\\w)-\\n(\\w)", with: "$1$2", options: .regularExpression)
        joined = joined.replacingOccurrences(of: "([^\\n])\\n(?!\\n)", with: "$1 ", options: .regularExpression)
        let paragraphs = Sentences.paragraphs(from: joined)
        if paragraphs.isEmpty {
            throw NSError(domain: "Pairread", code: 3, userInfo: [NSLocalizedDescriptionKey: "Could not extract text from PDF"])
        }
        let resolved = (title?.isEmpty == false ? title! : fallbackTitle)
        return (resolved, paragraphs)
    }

    private static func parseEpub(url: URL, fallbackTitle: String) throws -> (title: String, paragraphs: [Paragraph]) {
        let archive = try Archive(url: url, accessMode: .read)
        guard let container = try extractText(archive, path: "META-INF/container.xml") else {
            throw NSError(domain: "Pairread", code: 4, userInfo: [NSLocalizedDescriptionKey: "Invalid EPUB: missing container.xml"])
        }
        guard let rootMatch = container.range(of: #"full-path="([^"]+)""#, options: .regularExpression) else {
            throw NSError(domain: "Pairread", code: 5, userInfo: [NSLocalizedDescriptionKey: "Invalid EPUB: no rootfile"])
        }
        let snippet = String(container[rootMatch])
        let opfPath = snippet.replacingOccurrences(of: "full-path=\"", with: "").replacingOccurrences(of: "\"", with: "")
        guard let opf = try extractText(archive, path: opfPath) else {
            throw NSError(domain: "Pairread", code: 6, userInfo: [NSLocalizedDescriptionKey: "Invalid EPUB: missing OPF"])
        }
        let opfDir = opfPath.contains("/") ? String(opfPath[..<opfPath.lastIndex(of: "/")!]) + "/" : ""
        var title = fallbackTitle
        if let tRange = opf.range(of: #"<dc:title[^>]*>([^<]+)</dc:title>"#, options: [.regularExpression, .caseInsensitive]) {
            let raw = String(opf[tRange])
            if let inner = raw.range(of: ">") {
                title = String(raw[inner.upperBound...]).replacingOccurrences(of: "</dc:title>", with: "", options: .caseInsensitive)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
            }
        }

        var manifest: [String: (href: String, type: String)] = [:]
        let itemRegex = try NSRegularExpression(pattern: #"<item\b[^>]*\bid="([^"]+)"[^>]*>"#, options: .caseInsensitive)
        let opfNs = opf as NSString
        for match in itemRegex.matches(in: opf, range: NSRange(location: 0, length: opfNs.length)) {
            let tag = opfNs.substring(with: match.range)
            let id = opfNs.substring(with: match.range(at: 1))
            let href = firstAttr(tag, "href") ?? ""
            let type = firstAttr(tag, "media-type") ?? ""
            if !href.isEmpty { manifest[id] = (href, type) }
        }

        var spine: [String] = []
        let spineRegex = try NSRegularExpression(pattern: #"<itemref\b[^>]*\bidref="([^"]+)""#, options: .caseInsensitive)
        for match in spineRegex.matches(in: opf, range: NSRange(location: 0, length: opfNs.length)) {
            spine.append(opfNs.substring(with: match.range(at: 1)))
        }

        var chunks: [String] = []
        for id in spine {
            guard let item = manifest[id] else { continue }
            let isHtml = item.type.range(of: "html|xml|xhtml", options: [.regularExpression, .caseInsensitive]) != nil
                || item.href.range(of: #"\.x?html?$"#, options: [.regularExpression, .caseInsensitive]) != nil
            if !isHtml { continue }
            let full = resolvePath(base: opfDir + "x", rel: item.href)
            let html = try extractText(archive, path: full)
                ?? extractText(archive, path: item.href)
                ?? extractText(archive, path: opfDir + item.href)
            guard let html else { continue }
            let text = stripHtml(html).trimmingCharacters(in: .whitespacesAndNewlines)
            if !text.isEmpty { chunks.append(text) }
        }
        let raw = chunks.joined(separator: "\n\n")
        if raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            throw NSError(domain: "Pairread", code: 7, userInfo: [NSLocalizedDescriptionKey: "Could not extract text from EPUB"])
        }
        return (title, Sentences.paragraphs(from: raw))
    }

    private static func extractText(_ archive: Archive, path: String) throws -> String? {
        guard let entry = archive[path] else { return nil }
        var data = Data()
        _ = try archive.extract(entry, consumer: { chunk in data.append(chunk) })
        return String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1)
    }

    private static func firstAttr(_ tag: String, _ name: String) -> String? {
        guard let regex = try? NSRegularExpression(pattern: "\(name)=\"([^\"]+)\"", options: .caseInsensitive) else { return nil }
        let ns = tag as NSString
        guard let match = regex.firstMatch(in: tag, range: NSRange(location: 0, length: ns.length)) else { return nil }
        return ns.substring(with: match.range(at: 1))
    }

    private static func resolvePath(base: String, rel: String) -> String {
        if rel.hasPrefix("http") || rel.hasPrefix("data:") { return rel }
        var parts = base.split(separator: "/").map(String.init).filter { !$0.isEmpty }
        if !parts.isEmpty { parts.removeLast() }
        for seg in rel.replacingOccurrences(of: "^/", with: "", options: .regularExpression).split(separator: "/") {
            if seg == ".." { _ = parts.popLast() }
            else if seg != "." { parts.append(String(seg)) }
        }
        return parts.joined(separator: "/")
    }

    private static func stripHtml(_ html: String) -> String {
        var s = html
        s = s.replacingOccurrences(of: #"<(script|style)[^>]*>[\s\S]*?</\1>"#, with: "", options: [.regularExpression, .caseInsensitive])
        s = s.replacingOccurrences(of: #"<br\s*/?>"#, with: "\n", options: [.regularExpression, .caseInsensitive])
        s = s.replacingOccurrences(of: #"</(p|div|h[1-6]|li|tr|blockquote|section|article)>"#, with: "\n\n", options: [.regularExpression, .caseInsensitive])
        s = s.replacingOccurrences(of: #"<[^>]+>"#, with: " ", options: .regularExpression)
        let entities = ["&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\""]
        for (k, v) in entities { s = s.replacingOccurrences(of: k, with: v) }
        return s
    }
}
