//! ProjectLibre's own files (`.pod`).
//!
//! A `.pod` is the project as serialized Java objects, then a separator, then the same project
//! as Microsoft Project XML (ProjectLibre's `LocalFileImporter` writes them in that order).
//! rplan reads the XML part.
//!
//! rplan doesn't write `.pod` files: ProjectLibre opens the Java part, and only falls back to
//! the XML when that part is damaged (some versions don't do even that). Writing objects of its
//! private classes would break with every version, so the way back is the XML export, which
//! ProjectLibre opens like any other project.

use crate::formats::notes::Note;
use crate::model::Project;
use crate::mspdi;

const SEPARATOR: &[u8] = b"@@@@@@@@@@ProjectLibreSeparator_MSXML@@@@@@@@@@";

pub fn import(bytes: &[u8]) -> Result<(Project, Vec<Note>), String> {
    // The first byte is rare enough to skip quickly through the Java part.
    let found = bytes.iter().enumerate().filter(|(_, b)| **b == SEPARATOR[0]).map(|(i, _)| i).find(|&i| bytes[i..].starts_with(SEPARATOR));
    if let Some(i) = found {
        let xml = bytes[i + SEPARATOR.len()..].trim_ascii();
        if xml.is_empty() {
            return Err("this ProjectLibre file is cut short: its last part is missing. Open it in ProjectLibre, choose File > Save As with the type “Microsoft Project XML”, and import that file".into());
        }
        return mspdi::import_bytes(xml).map_err(|e| format!("the project inside this ProjectLibre file can't be read ({e}). Open it in ProjectLibre, choose File > Save As with the type “Microsoft Project XML”, and import that file"));
    }
    if bytes.starts_with(&[0xac, 0xed]) {
        return Err("this .pod file has no copy of the project that other programs can read: an old version of ProjectLibre (before 1.5.5) or OpenProj saved it, or it has no tasks. Open it in a current ProjectLibre and save it again, or choose File > Save As with the type “Microsoft Project XML”, and import that file".into());
    }
    // ProjectLibre has saved plain XML under this name too.
    match mspdi::decode(bytes) {
        Ok(s) if s.trim_start().starts_with('<') => mspdi::import_with_notes(&s),
        _ => Err("this isn't a ProjectLibre file".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const XML: &str = include_str!("../tests/fixtures/projectlibre.xml");

    fn pod(xml: &[u8]) -> Vec<u8> {
        let mut b = vec![0xac, 0xed, 0, 5, b't', 0, 3, b'1', b'.', b'9'];
        b.extend(b"sr com.projity.server.data.ProjectData @@@ \xff\x00<xml?>");
        b.extend(SEPARATOR);
        b.extend(xml);
        b
    }

    #[test]
    fn reads_the_xml_part() {
        let (p, _) = import(&pod(XML.as_bytes())).unwrap();
        assert_eq!((p.name.as_str(), p.tasks.len(), p.currency.as_str()), ("Office Move", 5, "€"));
        assert_eq!(p.serialize(), mspdi::import(XML).unwrap().serialize());
        assert_eq!(import(XML.as_bytes()).unwrap().0.name, "Office Move", "XML saved as .pod");
    }

    #[test]
    fn says_what_to_do_when_there_is_no_xml() {
        let whole = pod(b"");
        let old = &whole[..whole.len() - SEPARATOR.len()];
        assert!(import(old).unwrap_err().contains("save it again"));
        assert!(import(&whole).unwrap_err().contains("cut short"));
        assert!(import(&pod(b"<Project><Tasks>")).unwrap_err().contains("Save As"));
        assert!(import(b"").is_err() && import(b"PK\x03\x04").is_err() && import(&[0xff; 40]).is_err());
    }
}
