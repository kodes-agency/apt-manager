// Where scripts/prepare.mjs downloads the OCR models from, and the sha256 each download must have. Every URL names a
// commit, so a change upstream can never change what is shipped; a mismatch stops the build.

// DoubangoTelecom/tesseractMRZ (BSD-3-Clause) at its latest commit (2020-01-05). The model file has not changed since
// it was added in 0f039b6 (2019-05-27): the same git blob 114e152b. The digest is of the file as downloaded, before
// prepare gzips it; the served mrz.traineddata.gz unzips to exactly these bytes.
const MRZ_COMMIT = '1e7adfecda5f3c9ae1fb12cf6b4b8c3958c63e46'
// tesseract-ocr/tessdata_fast (Apache-2.0): LSTM "4.00.00alpha:eng:synth20170629" and the Bulgarian model at the same
// commit. The digests are of the downloads; prepare then drops the dictionaries before gzipping, so the served files
// differ from them.
const TESSDATA_FAST_COMMIT = '87416418657359cb625c412a48b6e1d6d41c29bd'

export const MODEL_PINS = Object.freeze({
  mrz: Object.freeze({
    url: `https://raw.githubusercontent.com/DoubangoTelecom/tesseractMRZ/${MRZ_COMMIT}/tessdata_fast/mrz.traineddata`,
    licenseUrl: `https://raw.githubusercontent.com/DoubangoTelecom/tesseractMRZ/${MRZ_COMMIT}/LICENSE`,
    sha256: 'ece2a54f125a73792f9cec74e6f8e62f6e5e00c7f19153ba865af689be5b5f01',
  }),
  eng: Object.freeze({
    url: `https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/${TESSDATA_FAST_COMMIT}/eng.traineddata`,
    licenseUrl: `https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/${TESSDATA_FAST_COMMIT}/LICENSE`,
    sha256: '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2',
  }),
  bul: Object.freeze({
    url: `https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/${TESSDATA_FAST_COMMIT}/bul.traineddata`,
    licenseUrl: `https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/${TESSDATA_FAST_COMMIT}/LICENSE`,
    sha256: 'aebc9b0fcc8cfaf8a9f38a02bb7b85052bd850744696a2c11cf0081820e5b21e',
  }),
})
