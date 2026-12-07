// Where scripts/prepare.mjs downloads the OCR model from, and the sha256 the download must have. Every URL names a
// commit, so a change upstream can never change what is shipped; a mismatch stops the build.

// DoubangoTelecom/tesseractMRZ (BSD-3-Clause) at its latest commit (2020-01-05). The model file has not changed since
// it was added in 0f039b6 (2019-05-27): the same git blob 114e152b. The digest is of the file as downloaded, before
// prepare gzips it; the served mrz.traineddata.gz unzips to exactly these bytes.
const MRZ_COMMIT = '1e7adfecda5f3c9ae1fb12cf6b4b8c3958c63e46'

export const MODEL_PINS = Object.freeze({
  mrz: Object.freeze({
    url: `https://raw.githubusercontent.com/DoubangoTelecom/tesseractMRZ/${MRZ_COMMIT}/tessdata_fast/mrz.traineddata`,
    licenseUrl: `https://raw.githubusercontent.com/DoubangoTelecom/tesseractMRZ/${MRZ_COMMIT}/LICENSE`,
    sha256: 'ece2a54f125a73792f9cec74e6f8e62f6e5e00c7f19153ba865af689be5b5f01',
  }),
})
