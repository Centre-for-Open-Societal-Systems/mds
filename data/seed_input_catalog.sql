-- Standalone idempotent seed script for Agricultural Inputs Catalog (INPUT_CATALOG).
-- Works on both staging/production Postgres and local Postgres without raw_client tables.

BEGIN;

ALTER TABLE g2p_attributes ADD COLUMN IF NOT EXISTS table_type VARCHAR(20);

ALTER TABLE g2p_list_versions DISABLE TRIGGER trg_g2p_list_versions_guard;
ALTER TABLE g2p_list_version_values DISABLE TRIGGER trg_g2p_list_version_values_guard;

WITH schema_def AS (
  SELECT '{
    "type": "object",
    "properties": {
      "input_code": {"type": "string", "title": "Input Code", "description": "Unique agricultural input code"},
      "trade_name": {"type": "string", "title": "Trade Name", "description": "Commercial product or blend name"},
      "input_category": {"type": "string", "title": "Input Category", "description": "Category (Inorganic, Organic, Pesticide, etc.)"},
      "nutrient_composition": {"type": "string", "title": "Nutrient / Active Composition", "description": "Chemical formula or nutrient analysis"},
      "manufacturer": {"type": "string", "title": "Manufacturer", "description": "Manufacturer or importing distributor"},
      "application_method": {"type": "string", "title": "Application Method", "description": "Recommended application technique"},
      "recommended_crops": {"type": "string", "title": "Recommended Crops", "description": "Suitable crops"},
      "recommended_dosage": {"type": "string", "title": "Recommended Dosage", "description": "Standard application dosage"},
      "license_number": {"type": "string", "title": "License Number", "description": "Official Ministry registration number"},
      "safety_precautions": {"type": "string", "title": "Safety Precautions", "description": "Handling and safety guidance"},
      "description": {"type": "string", "title": "Description", "description": "Detailed product description"},
      "certification_status": {"type": "string", "title": "Certification Status", "enum": ["CERTIFIED", "UNCERTIFIED", "PROVISIONAL"], "default": "UNCERTIFIED", "description": "CERTIFIED, UNCERTIFIED or PROVISIONAL. New entries start UNCERTIFIED."}
    },
    "required": ["input_code", "input_category", "manufacturer"],
    "additionalProperties": false
  }'::jsonb AS attr_schema
)
INSERT INTO g2p_attributes (
    attribute_id, attribute_code, attribute_display, is_hierarchical,
    description, domain, owner_org, visibility, current_version_no,
    attribute_schema, table_type
)
SELECT
    'INPUT_CATALOG',
    'INPUT_CATALOG',
    'Agricultural Inputs Catalog',
    FALSE,
    'National reference catalog of approved agricultural inputs: fertilizers, pesticides, soil amendments, and seed treatments',
    'agriculture',
    'Ministry of Agriculture (MoA)',
    'public',
    COALESCE((SELECT MAX(version_no) FROM g2p_list_versions WHERE list_id = 'INPUT_CATALOG' AND status = 'PUBLISHED'), 1),
    s.attr_schema,
    'catalog'
FROM schema_def s
ON CONFLICT (attribute_id) DO UPDATE SET
    attribute_code = EXCLUDED.attribute_code,
    attribute_display = EXCLUDED.attribute_display,
    is_hierarchical = EXCLUDED.is_hierarchical,
    description = EXCLUDED.description,
    owner_org = EXCLUDED.owner_org,
    attribute_schema = EXCLUDED.attribute_schema,
    table_type = COALESCE(g2p_attributes.table_type, 'catalog');

INSERT INTO g2p_list_versions (
    list_id, version_no, list_code, display, is_hierarchical,
    attribute_schema, status, change_note, effective_from, published_at
)
SELECT
    'INPUT_CATALOG',
    1,
    'INPUT_CATALOG',
    'Agricultural Inputs Catalog',
    FALSE,
    attribute_schema,
    'PUBLISHED',
    'Initial seed: Ethiopian Ministry of Agriculture approved agricultural inputs',
    '1970-01-01 00:00:00+00',
    NOW()
FROM g2p_attributes
WHERE attribute_id = 'INPUT_CATALOG'
ON CONFLICT (list_id, version_no) DO UPDATE SET
    list_code = EXCLUDED.list_code,
    display = EXCLUDED.display,
    attribute_schema = EXCLUDED.attribute_schema,
    status = 'PUBLISHED';

WITH inputs(value_code, display, sort_order, attrs) AS (
  VALUES
    ('FERT-NPSB', 'NPSB Soil Blend', 1, '{"mds_id":"IN-1","input_code":"FERT-NPSB","trade_name":"NPSB Soil Blend","input_category":"INORGANIC_FERTILIZER","nutrient_composition":"18.9% N, 37.7% P2O5, 6.95% S, 0.1% B","manufacturer":"OCP Group / Ministry of Agriculture","application_method":"Basal row application at planting","recommended_crops":"Wheat, Teff, Barley, Maize","recommended_dosage":"100 kg/ha","license_number":"MOA-REG-FERT-2021-001","safety_precautions":"Store in dry cool place. Keep away from water sources.","description":"National standard inorganic fertilizer blend for Ethiopian acidic/depleted soils.","certification_status":"CERTIFIED"}'::jsonb),
    ('FERT-UREA', 'Urea 46-0-0', 2, '{"mds_id":"IN-2","input_code":"FERT-UREA","trade_name":"Urea 46-0-0","input_category":"INORGANIC_FERTILIZER","nutrient_composition":"46% Total Nitrogen (N)","manufacturer":"Ethio-Agri Import Corp","application_method":"Split top-dressing at active tillering","recommended_crops":"All Cereals, Horticultural Crops","recommended_dosage":"100 kg/ha","license_number":"MOA-REG-FERT-2021-002","safety_precautions":"Store under roof. Hygroscopic - keep sealed.","description":"High analysis nitrogen fertilizer for vegetative vigor and protein synthesis.","certification_status":"CERTIFIED"}'::jsonb),
    ('FERT-DAP', 'DAP 18-46-0', 3, '{"mds_id":"IN-3","input_code":"FERT-DAP","trade_name":"DAP 18-46-0","input_category":"INORGANIC_FERTILIZER","nutrient_composition":"18% N, 46% P2O5","manufacturer":"Ethiopian Agricultural Businesses Corporation","application_method":"Basal application at sowing","recommended_crops":"Teff, Wheat, Barley, Sorghum","recommended_dosage":"100 kg/ha","license_number":"MOA-REG-FERT-2020-003","safety_precautions":"Keep dry. Avoid direct contact with seeds.","description":"High phosphorus basal fertilizer for root establishment and early seedling vigor.","certification_status":"CERTIFIED"}'::jsonb),
    ('FERT-COMPOST', 'Bio-Green Vermicompost', 4, '{"mds_id":"IN-4","input_code":"FERT-COMPOST","trade_name":"Bio-Green Vermicompost","input_category":"ORGANIC_FERTILIZER","nutrient_composition":"Rich in humic acid, 2.5% N, 1.8% P, 2.0% K","manufacturer":"EcoFarm Inputs PLC","application_method":"Soil mixing at 2-5 tons/hectare","recommended_crops":"Vegetables, Seedlings, Coffee nurseries","recommended_dosage":"2500 kg/ha","license_number":"MOA-REG-ORG-2022-014","safety_precautions":"Keep aerated and moist. Avoid direct sunlight.","description":"Enriched organic vermicompost improving soil biology and water retention.","certification_status":"CERTIFIED"}'::jsonb),
    ('FERT-BIO-RHIZO', 'Legume Bio-Rhizobium', 5, '{"mds_id":"IN-5","input_code":"FERT-BIO-RHIZO","trade_name":"Legume Bio-Rhizobium","input_category":"BIO_FERTILIZER","nutrient_composition":"Live Rhizobium leguminosarum strain (> 10^9 CFU/g)","manufacturer":"National Soil Testing Lab / Holetta","application_method":"Seed coating slurry before sowing","recommended_crops":"Faba Bean, Chickpea, Lentils, Soybean","recommended_dosage":"500 g per 50 kg seed","license_number":"MOA-REG-BIO-2021-005","safety_precautions":"Do not expose to sunlight or chemical pesticides. Store below 25C.","description":"Biological nitrogen-fixing inoculant for pulse and oilseed legume crops.","certification_status":"CERTIFIED"}'::jsonb),
    ('FERT-ZINC-BORON', 'Agri-Zinc & Boron Micronutrients', 6, '{"mds_id":"IN-6","input_code":"FERT-ZINC-BORON","trade_name":"Agri-Zinc & Boron Micronutrients","input_category":"MICRONUTRIENT","nutrient_composition":"12% Chelated Zinc (Zn), 5% Boron (B)","manufacturer":"Yara International / Ethiopian Agrochemicals","application_method":"Foliar spray during vegetative stage","recommended_crops":"Coffee, Maize, Wheat, Fruit trees","recommended_dosage":"1.5 L/ha in 300L water","license_number":"MOA-REG-MICRO-2023-008","safety_precautions":"Wear protective gear during spraying. Wash hands after use.","description":"Chelated foliar micronutrient blend correcting widespread Zn and B deficiencies.","certification_status":"CERTIFIED"}'::jsonb),
    ('AMEND-LIME', 'Agricultural Dolomitic Lime', 7, '{"mds_id":"IN-7","input_code":"AMEND-LIME","trade_name":"Agricultural Dolomitic Lime","input_category":"SOIL_AMENDMENT","nutrient_composition":"85% CaCO3 + MgCO3, Neutralizing Value 95%","manufacturer":"Ethiopian Mineral Development SC","application_method":"Broadcast and incorporation before rains","recommended_crops":"All crops on acidic soils (pH < 5.5)","recommended_dosage":"2500 kg/ha","license_number":"MOA-REG-SOIL-2019-002","safety_precautions":"Wear dust mask and eye protection during spreading.","description":"Crushed dolomitic limestone for acidic soil neutralization and calcium supply.","certification_status":"CERTIFIED"}'::jsonb),
    ('INP-DELTAMETHRIN-01', 'Decis Deltamethrin 2.5% EC', 8, '{"mds_id":"IN-8","input_code":"INP-DELTAMETHRIN-01","trade_name":"Decis Deltamethrin 2.5% EC","input_category":"INSECTICIDE","nutrient_composition":"Deltamethrin 25 g/L EC","manufacturer":"Bayer CropScience / Ethiopian Import PLC","application_method":"Foliar spray","recommended_crops":"Wheat, Teff, Barley, Maize, Vegetables","recommended_dosage":"0.5 L/ha in 200L water","license_number":"MOA-REG-PEST-2020-045","safety_precautions":"Class II moderately hazardous. Withholding period 14 days.","description":"Fast-acting pyrethroid insecticide controlling caterpillars, aphids, and beetles.","certification_status":"CERTIFIED"}'::jsonb),
    ('INP-HERB-24D', '2,4-D Amine 720 SL', 9, '{"mds_id":"IN-9","input_code":"INP-HERB-24D","trade_name":"2,4-D Amine 720 SL","input_category":"HERBICIDE","nutrient_composition":"2,4-D dimethylamine salt 720 g/L SL","manufacturer":"Adama Agricultural Solutions","application_method":"Post-emergence selective foliar spray","recommended_crops":"Teff, Wheat, Barley","recommended_dosage":"1.2 L/ha in 200L water","license_number":"MOA-REG-HERB-2019-012","safety_precautions":"Avoid drift onto broadleaf crops. Wear protective rubber gloves.","description":"Selective hormone-type herbicide controlling broadleaf weeds in cereal crops.","certification_status":"CERTIFIED"}'::jsonb),
    ('INP-FUNG-MANCOZEB', 'Mancozeb 80% WP Broad Spectrum', 10, '{"mds_id":"IN-10","input_code":"INP-FUNG-MANCOZEB","trade_name":"Mancozeb 80% WP Broad Spectrum","input_category":"FUNGICIDE","nutrient_composition":"Mancozeb 800 g/kg WP","manufacturer":"UPL Corporation / Green Agri Ethiopia","application_method":"Preventative foliar spray","recommended_crops":"Potato, Tomato, Wheat, Coffee","recommended_dosage":"2.0 kg/ha in 400L water","license_number":"MOA-REG-FUNG-2021-033","safety_precautions":"Do not harvest within 7 days of treatment. Store away from food.","description":"Broad-spectrum contact fungicide controlling late blight, rust, and leaf spots.","certification_status":"CERTIFIED"}'::jsonb),
    ('INP-SEED-APRON', 'Apron Star 42 WS', 11, '{"mds_id":"IN-11","input_code":"INP-SEED-APRON","trade_name":"Apron Star 42 WS","input_category":"SEED_TREATMENT","nutrient_composition":"Difenoconazole 20 g/kg + Metalaxyl-M 200 g/kg + Thiamethoxam 200 g/kg","manufacturer":"Syngenta Crop Protection","application_method":"Seed dressing slurry before planting","recommended_crops":"Maize, Sorghum, Cotton, Pulses","recommended_dosage":"10 g per 4 kg seed","license_number":"MOA-REG-SEDT-2022-009","safety_precautions":"Treated seed must not be used for food or animal feed.","description":"Combined fungicide and systemic insecticide seed dressing for early crop vigor.","certification_status":"CERTIFIED"}'::jsonb)
)
INSERT INTO g2p_list_version_values (
    list_id, version_no, value_id, value_code, display, sort_order, attributes, status
)
SELECT
    'INPUT_CATALOG',
    1,
    i.value_code,
    i.value_code,
    i.display,
    i.sort_order,
    i.attrs,
    'ACTIVE'
FROM inputs i
ON CONFLICT (list_id, version_no, value_id) DO UPDATE SET
    value_code = EXCLUDED.value_code,
    display = EXCLUDED.display,
    sort_order = EXCLUDED.sort_order,
    attributes = EXCLUDED.attributes,
    status = EXCLUDED.status;

SELECT g2p_catalogue_materialise_list('INPUT_CATALOG');

ALTER TABLE g2p_list_versions ENABLE TRIGGER trg_g2p_list_versions_guard;
ALTER TABLE g2p_list_version_values ENABLE TRIGGER trg_g2p_list_version_values_guard;

COMMIT;
