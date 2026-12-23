// WebAssembly port of the engine side of Brave Shields.
//
// It mirrors brave-core's
//   components/brave_shields/core/browser/ad_block_engine.cc          (AdBlockEngine)
//   components/brave_shields/core/browser/ad_block_engine_wrapper.cc  (AdBlockEngineWrapper)
//   components/cosmetic_filters/browser/cosmetic_filters_resources.cc
// on top of the very same engine Brave ships: brave/adblock-rust.
//
// Like Brave, it keeps two engines:
//   * the "default" engine: lists marked `first_party_protections` in Brave's catalog
//     (Brave Default/Privacy filters). In Standard mode it does not block first-party
//     requests and its generic cosmetic rules are checked against 1p content.
//   * the "additional" engine: every other enabled list (regional, cookie notices,
//     custom filters...). Its rules always apply.
//
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this file,
// You can obtain one at https://mozilla.org/MPL/2.0/.

use std::collections::HashSet;

use adblock::lists::{FilterFormat, ParseOptions, RuleTypes};
use adblock::request::Request;
use adblock::resources::{PermissionMask, Resource};
use adblock::url_parser::parse_url;
use adblock::{Engine, FilterSet};
use serde::Serialize;
use serde_json::{Map, Value, json};
use wasm_bindgen::prelude::*;

/// Builds one engine from several lists. Mirrors brave-core feeding a FilterSet.
#[wasm_bindgen]
pub struct EngineBuilder {
    set: FilterSet,
}

#[wasm_bindgen]
impl EngineBuilder {
    /// `debug` keeps the text of every rule, so results can name the one that
    /// matched. It takes a lot more memory: only the request log uses it.
    #[wasm_bindgen(constructor)]
    pub fn new(debug: Option<bool>) -> EngineBuilder {
        EngineBuilder {
            set: FilterSet::new(debug.unwrap_or(false)),
        }
    }

    /// `permission_mask` comes from the list catalog (`permission_mask`), it
    /// grants trusted lists access to privileged scriptlets, as in Brave.
    pub fn add_list(&mut self, text: String, permission_mask: u8) {
        let opts = ParseOptions {
            format: FilterFormat::Standard,
            rule_types: RuleTypes::All,
            permissions: PermissionMask::from_bits(permission_mask),
        };
        self.set.add_filter_list(text, opts);
    }

    /// Compiles this engine alone and returns its serialized form, so the two
    /// engines can be rebuilt and cached independently (editing a custom filter
    /// doesn't recompile Brave's default lists).
    pub fn build(self) -> Vec<u8> {
        Engine::new_with_filter_set(self.set).serialize()
    }
}

impl Default for EngineBuilder {
    fn default() -> Self {
        Self::new(None)
    }
}

#[derive(Serialize, Default)]
struct NetResult {
    matched: bool,
    has_exception: bool,
    important: bool,
    redirect: Option<String>,
    rewritten_url: Option<String>,
    filter: Option<String>,
    exception: Option<String>,
}

fn same_domain_or_host(a: &str, b: &str) -> bool {
    match (parse_url(a), parse_url(b)) {
        (Some(a), Some(b)) => {
            let (da, db) = (a.domain(), b.domain());
            if !da.is_empty() && !db.is_empty() {
                da == db
            } else {
                a.hostname() == b.hostname()
            }
        }
        _ => false,
    }
}

fn check(
    engine: &Engine,
    url: &str,
    request_type: &str,
    initiator: &str,
    method: &str,
    previously_matched_rule: bool,
    previously_matched_exception: bool,
) -> NetResult {
    let Some(parsed) = parse_url(url) else {
        return NetResult::default();
    };
    // "Determine third-party here so the library doesn't need to figure it out."
    let is_third_party = !same_domain_or_host(url, initiator);
    let initiator_host = parse_url(initiator)
        .map(|p| p.hostname().to_string())
        .unwrap_or_default();
    let request = Request::preparsed(
        &parsed.url,
        parsed.hostname(),
        &initiator_host,
        request_type,
        is_third_party,
        method,
    );
    let r = engine.check_network_request_subset(
        &request,
        previously_matched_rule || previously_matched_exception,
        !previously_matched_exception,
    );
    NetResult {
        matched: r.filter.is_some(),
        has_exception: r.exception.is_some(),
        important: r.important,
        redirect: r.redirect,
        rewritten_url: r.rewritten_url,
        filter: r.filter.and_then(|f| f.raw_line),
        exception: r.exception.and_then(|f| f.raw_line),
    }
}

fn cosmetic_value(engine: &Engine, url: &str) -> Map<String, Value> {
    let res = engine.url_cosmetic_resources(url);
    match serde_json::to_value(res) {
        Ok(Value::Object(m)) => m,
        _ => Map::new(),
    }
}

fn str_list(m: &Map<String, Value>, key: &str) -> Vec<String> {
    m.get(key)
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

/// Port of AdBlockEngineWrapper::StripProceduralFilters: keep only action
/// filters whose selector is a single plain `css-selector`.
fn strip_procedural(list: Vec<String>) -> Vec<String> {
    list.into_iter()
        .filter(|s| match serde_json::from_str::<Value>(s) {
            Ok(v) => match v.get("selector").and_then(|x| x.as_array()) {
                Some(sel) if sel.len() == 1 => {
                    sel[0].get("type").and_then(|t| t.as_str()) == Some("css-selector")
                }
                Some(_) => false,
                None => true,
            },
            Err(_) => true,
        })
        .collect()
}

/// Both engines together. Port of brave_shields::AdBlockEngineWrapper.
#[wasm_bindgen]
pub struct Shields {
    default_engine: Engine,
    additional_engine: Engine,
}

#[wasm_bindgen]
impl Shields {
    #[wasm_bindgen(constructor)]
    pub fn new(default_lists: EngineBuilder, additional_lists: EngineBuilder) -> Shields {
        Shields {
            default_engine: Engine::new_with_filter_set(default_lists.set),
            additional_engine: Engine::new_with_filter_set(additional_lists.set),
        }
    }

    /// Restores both engines from `serialize_default` / `serialize_additional`
    /// output (fast startup, like Brave's DAT cache).
    pub fn deserialize(default_dat: &[u8], additional_dat: &[u8]) -> Result<Shields, JsError> {
        let mut d = Engine::default();
        d.deserialize(default_dat)
            .map_err(|e| JsError::new(&format!("default engine: {e:?}")))?;
        let mut a = Engine::default();
        a.deserialize(additional_dat)
            .map_err(|e| JsError::new(&format!("additional engine: {e:?}")))?;
        Ok(Shields {
            default_engine: d,
            additional_engine: a,
        })
    }

    pub fn serialize_default(&self) -> Vec<u8> {
        self.default_engine.serialize()
    }

    pub fn serialize_additional(&self) -> Vec<u8> {
        self.additional_engine.serialize()
    }

    /// Brave's `resources.json` (scriptlets + redirect resources).
    pub fn use_resources(&mut self, resources_json: &str) -> Result<u32, JsError> {
        let res: Vec<Resource> = serde_json::from_str(resources_json)
            .map_err(|e| JsError::new(&format!("resources.json: {e}")))?;
        let n = res.len() as u32;
        self.default_engine.use_resources(res.clone());
        self.additional_engine.use_resources(res);
        Ok(n)
    }

    /// Port of AdBlockEngineWrapper::ShouldStartRequest. Returns JSON.
    pub fn should_start_request(
        &self,
        url: &str,
        request_type: &str,
        initiator: &str,
        method: &str,
        aggressive: bool,
    ) -> String {
        let mut fp = check(
            &self.default_engine,
            url,
            request_type,
            initiator,
            method,
            false,
            false,
        );
        // removeparam results from the default engine are always ignored
        fp.rewritten_url = None;

        if aggressive || !same_domain_or_host(url, initiator) {
            if fp.important {
                return serde_json::to_string(&fp).unwrap_or_default();
            }
        } else {
            // first-party request in standard mode: only keep the exception
            fp = NetResult {
                has_exception: fp.has_exception,
                exception: fp.exception,
                ..Default::default()
            };
        }

        let request_url = fp.rewritten_url.clone().unwrap_or_else(|| url.to_string());
        let mut r = check(
            &self.additional_engine,
            &request_url,
            request_type,
            initiator,
            method,
            fp.matched,
            fp.has_exception,
        );
        r.matched |= fp.matched;
        r.has_exception |= fp.has_exception;
        r.important |= fp.important;
        if r.filter.is_none() {
            r.filter = fp.filter;
        }
        if r.exception.is_none() {
            r.exception = fp.exception;
        }
        if r.redirect.is_none() {
            r.redirect = fp.redirect;
        }
        serde_json::to_string(&r).unwrap_or_default()
    }

    /// Port of AdBlockEngineWrapper::UrlCosmeticResources +
    /// CosmeticFiltersResources::UrlCosmeticResources. Returns JSON.
    pub fn url_cosmetic_resources(&self, url: &str, aggressive: bool) -> String {
        let mut res = cosmetic_value(&self.default_engine, url);

        let mut procedural = str_list(&res, "procedural_actions");
        if !aggressive {
            // `:has` selectors from the default engine are not hidden in standard mode
            let hide: Vec<String> = str_list(&res, "hide_selectors")
                .into_iter()
                .filter(|s| !s.contains(":has("))
                .collect();
            res.insert("hide_selectors".into(), json!(hide));
            procedural = strip_procedural(procedural);
        }

        // MergeResourcesInto(additional, res, force_hide=true)
        let add = cosmetic_value(&self.additional_engine, url);
        res.insert(
            "force_hide_selectors".into(),
            json!(str_list(&add, "hide_selectors")),
        );
        let mut exceptions = str_list(&res, "exceptions");
        exceptions.extend(str_list(&add, "exceptions"));
        res.insert("exceptions".into(), json!(exceptions));
        procedural.extend(str_list(&add, "procedural_actions"));
        res.insert("procedural_actions".into(), json!(procedural));

        let s1 = res
            .get("injected_script")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let s2 = add
            .get("injected_script")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        res.insert(
            "injected_script".into(),
            json!(format!("{{\n{s1}\n}}\n{{\n{s2}\n}}")),
        );
        if add.get("generichide").and_then(|v| v.as_bool()) == Some(true) {
            res.insert("generichide".into(), json!(true));
        }
        Value::Object(res).to_string()
    }

    /// Port of AdBlockEngineWrapper::GetCspDirectives: `$csp` rules from both
    /// engines, joined with commas. Empty string when there are none.
    pub fn csp_directives(&self, url: &str, request_type: &str, initiator: &str) -> String {
        let Some(parsed) = parse_url(url) else {
            return String::new();
        };
        let is_third_party = !same_domain_or_host(url, initiator);
        let initiator_host = parse_url(initiator)
            .map(|p| p.hostname().to_string())
            .unwrap_or_default();
        let request = Request::preparsed(
            &parsed.url,
            parsed.hostname(),
            &initiator_host,
            request_type,
            is_third_party,
            "GET",
        );
        let parts: Vec<String> = [&self.default_engine, &self.additional_engine]
            .iter()
            .filter_map(|e| e.get_csp_directives(&request))
            .collect();
        parts.join(",")
    }

    /// Port of AdBlockEngineWrapper::HiddenClassIdSelectors. Returns JSON.
    pub fn hidden_class_id_selectors(
        &self,
        classes: Vec<String>,
        ids: Vec<String>,
        exceptions: Vec<String>,
    ) -> String {
        let exc: HashSet<String> = exceptions.into_iter().collect();
        let hide = self
            .default_engine
            .hidden_class_id_selectors(&classes, &ids, &exc);
        let force = self
            .additional_engine
            .hidden_class_id_selectors(&classes, &ids, &exc);
        json!({ "hide_selectors": hide, "force_hide_selectors": force }).to_string()
    }
}

/// eTLD+1 of a URL using the engine's embedded Public Suffix List.
#[wasm_bindgen]
pub fn registrable_domain(url: &str) -> String {
    parse_url(url)
        .map(|p| {
            if p.domain().is_empty() {
                p.hostname().to_string()
            } else {
                p.domain().to_string()
            }
        })
        .unwrap_or_default()
}

/// net::registry_controlled_domains::SameDomainOrHost equivalent.
#[wasm_bindgen]
pub fn same_site(a: &str, b: &str) -> bool {
    same_domain_or_host(a, b)
}
