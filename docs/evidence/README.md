# Archived screenshots and artwork evidence

This folder retains the textual QA reports. The linked screenshots, contact sheets and historical art inputs are available in the [pre-cleanup Git snapshot](https://github.com/ThuleGamesDev/Aether-Crawl-/tree/fafd3b5a228565d0be1b1c95cc2a7d08bb268219/docs/evidence). Production game art is unchanged under `public/assets/`.

To rerun the optional static enemy art generator with its original inputs, first restore only the three archived `source-atlas-*.png` files from that snapshot into `docs/evidence/AB_R1B_HF1/art-audit/generated-static-enemies/` in a disposable checkout. Ordinary builds and tests do not need those inputs. Keep generated review images out of new commits unless they are needed as tracked inputs.
