/**
 * Contracted courier rate cards, copied unchanged from the prototype's rateData()
 * by scripts/extract-rate-data.mjs. Rates are provisional until confirmed against the contracts.
 */
import type { RateData } from '../lib/rates';

export const RATE_DATA: RateData = {
  "couriers": [
    {
      "id": "ats",
      "name": "ATS",
      "aliases": [
        "ats surface",
        "ats courier"
      ],
      "active": true,
      "priceModel": "weight_table",
      "codType": "flat_plus_pct",
      "codFlat": 16,
      "codPercentage": 1,
      "codMinimum": 0,
      "fuelSurcharge": 0,
      "gstRate": 18,
      "rtoCharge": 0,
      "extraCharges": [],
      "weightTable": [
        {
          "w": 0.25,
          "INTRA_CITY": 24,
          "INTRA_REGION": 27,
          "METRO": 28,
          "ROI": 28,
          "SPECIAL": 35
        },
        {
          "w": 0.5,
          "INTRA_CITY": 24,
          "INTRA_REGION": 27,
          "METRO": 28,
          "ROI": 28,
          "SPECIAL": 35
        },
        {
          "w": 1,
          "INTRA_CITY": 35,
          "INTRA_REGION": 40,
          "METRO": 42,
          "ROI": 45,
          "SPECIAL": 50
        },
        {
          "w": 1.5,
          "INTRA_CITY": 50,
          "INTRA_REGION": 50,
          "METRO": 50,
          "ROI": 50,
          "SPECIAL": 50
        },
        {
          "w": 2,
          "INTRA_CITY": 50,
          "INTRA_REGION": 50,
          "METRO": 50,
          "ROI": 50,
          "SPECIAL": 50
        },
        {
          "w": 2.5,
          "INTRA_CITY": 55,
          "INTRA_REGION": 55,
          "METRO": 55,
          "ROI": 55,
          "SPECIAL": 55
        },
        {
          "w": 3,
          "INTRA_CITY": 55,
          "INTRA_REGION": 55,
          "METRO": 55,
          "ROI": 55,
          "SPECIAL": 55
        },
        {
          "w": 3.5,
          "INTRA_CITY": 70,
          "INTRA_REGION": 70,
          "METRO": 72,
          "ROI": 72,
          "SPECIAL": 73
        },
        {
          "w": 4,
          "INTRA_CITY": 70,
          "INTRA_REGION": 70,
          "METRO": 72,
          "ROI": 72,
          "SPECIAL": 73
        },
        {
          "w": 4.5,
          "INTRA_CITY": 85,
          "INTRA_REGION": 85,
          "METRO": 89,
          "ROI": 89,
          "SPECIAL": 91
        },
        {
          "w": 5,
          "INTRA_CITY": 85,
          "INTRA_REGION": 85,
          "METRO": 89,
          "ROI": 89,
          "SPECIAL": 91
        },
        {
          "w": 5.5,
          "INTRA_CITY": 100,
          "INTRA_REGION": 100,
          "METRO": 106,
          "ROI": 106,
          "SPECIAL": 109
        },
        {
          "w": 6,
          "INTRA_CITY": 100,
          "INTRA_REGION": 100,
          "METRO": 106,
          "ROI": 106,
          "SPECIAL": 109
        },
        {
          "w": 6.5,
          "INTRA_CITY": 115,
          "INTRA_REGION": 115,
          "METRO": 123,
          "ROI": 123,
          "SPECIAL": 127
        },
        {
          "w": 7,
          "INTRA_CITY": 115,
          "INTRA_REGION": 115,
          "METRO": 123,
          "ROI": 123,
          "SPECIAL": 127
        },
        {
          "w": 7.5,
          "INTRA_CITY": 130,
          "INTRA_REGION": 130,
          "METRO": 140,
          "ROI": 140,
          "SPECIAL": 145
        },
        {
          "w": 8,
          "INTRA_CITY": 130,
          "INTRA_REGION": 130,
          "METRO": 140,
          "ROI": 140,
          "SPECIAL": 145
        },
        {
          "w": 8.5,
          "INTRA_CITY": 145,
          "INTRA_REGION": 145,
          "METRO": 157,
          "ROI": 157,
          "SPECIAL": 163
        },
        {
          "w": 9,
          "INTRA_CITY": 145,
          "INTRA_REGION": 145,
          "METRO": 157,
          "ROI": 157,
          "SPECIAL": 163
        },
        {
          "w": 9.5,
          "INTRA_CITY": 160,
          "INTRA_REGION": 160,
          "METRO": 174,
          "ROI": 174,
          "SPECIAL": 181
        },
        {
          "w": 10,
          "INTRA_CITY": 160,
          "INTRA_REGION": 160,
          "METRO": 174,
          "ROI": 174,
          "SPECIAL": 181
        },
        {
          "w": 10.5,
          "INTRA_CITY": 175,
          "INTRA_REGION": 175,
          "METRO": 191,
          "ROI": 191,
          "SPECIAL": 199
        },
        {
          "w": 11,
          "INTRA_CITY": 175,
          "INTRA_REGION": 175,
          "METRO": 191,
          "ROI": 191,
          "SPECIAL": 199
        },
        {
          "w": 11.5,
          "INTRA_CITY": 190,
          "INTRA_REGION": 190,
          "METRO": 208,
          "ROI": 208,
          "SPECIAL": 217
        },
        {
          "w": 12,
          "INTRA_CITY": 190,
          "INTRA_REGION": 190,
          "METRO": 208,
          "ROI": 208,
          "SPECIAL": 217
        },
        {
          "w": 12.5,
          "INTRA_CITY": 205,
          "INTRA_REGION": 205,
          "METRO": 225,
          "ROI": 225,
          "SPECIAL": 235
        },
        {
          "w": 13,
          "INTRA_CITY": 205,
          "INTRA_REGION": 205,
          "METRO": 225,
          "ROI": 225,
          "SPECIAL": 235
        },
        {
          "w": 13.5,
          "INTRA_CITY": 220,
          "INTRA_REGION": 220,
          "METRO": 242,
          "ROI": 242,
          "SPECIAL": 253
        },
        {
          "w": 14,
          "INTRA_CITY": 220,
          "INTRA_REGION": 220,
          "METRO": 242,
          "ROI": 242,
          "SPECIAL": 253
        },
        {
          "w": 14.5,
          "INTRA_CITY": 235,
          "INTRA_REGION": 235,
          "METRO": 259,
          "ROI": 259,
          "SPECIAL": 271
        },
        {
          "w": 15,
          "INTRA_CITY": 235,
          "INTRA_REGION": 235,
          "METRO": 259,
          "ROI": 259,
          "SPECIAL": 271
        },
        {
          "w": 15.5,
          "INTRA_CITY": 250,
          "INTRA_REGION": 250,
          "METRO": 276,
          "ROI": 276,
          "SPECIAL": 289
        },
        {
          "w": 16,
          "INTRA_CITY": 250,
          "INTRA_REGION": 250,
          "METRO": 276,
          "ROI": 276,
          "SPECIAL": 289
        },
        {
          "w": 16.5,
          "INTRA_CITY": 265,
          "INTRA_REGION": 265,
          "METRO": 293,
          "ROI": 293,
          "SPECIAL": 307
        },
        {
          "w": 17,
          "INTRA_CITY": 265,
          "INTRA_REGION": 265,
          "METRO": 293,
          "ROI": 293,
          "SPECIAL": 307
        },
        {
          "w": 17.5,
          "INTRA_CITY": 280,
          "INTRA_REGION": 280,
          "METRO": 310,
          "ROI": 310,
          "SPECIAL": 325
        },
        {
          "w": 18,
          "INTRA_CITY": 280,
          "INTRA_REGION": 280,
          "METRO": 310,
          "ROI": 310,
          "SPECIAL": 325
        },
        {
          "w": 18.5,
          "INTRA_CITY": 295,
          "INTRA_REGION": 295,
          "METRO": 327,
          "ROI": 327,
          "SPECIAL": 343
        },
        {
          "w": 19,
          "INTRA_CITY": 295,
          "INTRA_REGION": 295,
          "METRO": 327,
          "ROI": 327,
          "SPECIAL": 343
        },
        {
          "w": 19.5,
          "INTRA_CITY": 310,
          "INTRA_REGION": 310,
          "METRO": 344,
          "ROI": 344,
          "SPECIAL": 361
        },
        {
          "w": 20,
          "INTRA_CITY": 310,
          "INTRA_REGION": 310,
          "METRO": 344,
          "ROI": 344,
          "SPECIAL": 361
        },
        {
          "w": 20.5,
          "INTRA_CITY": 325,
          "INTRA_REGION": 325,
          "METRO": 361,
          "ROI": 361,
          "SPECIAL": 379
        },
        {
          "w": 21,
          "INTRA_CITY": 325,
          "INTRA_REGION": 325,
          "METRO": 361,
          "ROI": 361,
          "SPECIAL": 379
        },
        {
          "w": 21.5,
          "INTRA_CITY": 340,
          "INTRA_REGION": 340,
          "METRO": 378,
          "ROI": 378,
          "SPECIAL": 397
        },
        {
          "w": 22,
          "INTRA_CITY": 340,
          "INTRA_REGION": 340,
          "METRO": 378,
          "ROI": 378,
          "SPECIAL": 397
        },
        {
          "w": 22.5,
          "INTRA_CITY": 355,
          "INTRA_REGION": 355,
          "METRO": 395,
          "ROI": 395,
          "SPECIAL": 415
        },
        {
          "w": 23,
          "INTRA_CITY": 355,
          "INTRA_REGION": 355,
          "METRO": 395,
          "ROI": 395,
          "SPECIAL": 415
        },
        {
          "w": 23.5,
          "INTRA_CITY": 370,
          "INTRA_REGION": 370,
          "METRO": 412,
          "ROI": 412,
          "SPECIAL": 433
        },
        {
          "w": 24,
          "INTRA_CITY": 370,
          "INTRA_REGION": 370,
          "METRO": 412,
          "ROI": 412,
          "SPECIAL": 433
        },
        {
          "w": 24.5,
          "INTRA_CITY": 385,
          "INTRA_REGION": 385,
          "METRO": 429,
          "ROI": 429,
          "SPECIAL": 451
        },
        {
          "w": 25,
          "INTRA_CITY": 385,
          "INTRA_REGION": 385,
          "METRO": 429,
          "ROI": 429,
          "SPECIAL": 451
        },
        {
          "w": 25.5,
          "INTRA_CITY": 400,
          "INTRA_REGION": 400,
          "METRO": 446,
          "ROI": 446,
          "SPECIAL": 469
        },
        {
          "w": 26,
          "INTRA_CITY": 400,
          "INTRA_REGION": 400,
          "METRO": 446,
          "ROI": 446,
          "SPECIAL": 469
        },
        {
          "w": 26.5,
          "INTRA_CITY": 415,
          "INTRA_REGION": 415,
          "METRO": 463,
          "ROI": 463,
          "SPECIAL": 487
        },
        {
          "w": 27,
          "INTRA_CITY": 415,
          "INTRA_REGION": 415,
          "METRO": 463,
          "ROI": 463,
          "SPECIAL": 487
        },
        {
          "w": 27.5,
          "INTRA_CITY": 430,
          "INTRA_REGION": 430,
          "METRO": 480,
          "ROI": 480,
          "SPECIAL": 505
        },
        {
          "w": 28,
          "INTRA_CITY": 430,
          "INTRA_REGION": 430,
          "METRO": 480,
          "ROI": 480,
          "SPECIAL": 505
        },
        {
          "w": 28.5,
          "INTRA_CITY": 445,
          "INTRA_REGION": 445,
          "METRO": 497,
          "ROI": 497,
          "SPECIAL": 523
        },
        {
          "w": 29,
          "INTRA_CITY": 445,
          "INTRA_REGION": 445,
          "METRO": 497,
          "ROI": 497,
          "SPECIAL": 523
        },
        {
          "w": 29.5,
          "INTRA_CITY": 460,
          "INTRA_REGION": 460,
          "METRO": 514,
          "ROI": 514,
          "SPECIAL": 541
        },
        {
          "w": 30,
          "INTRA_CITY": 460,
          "INTRA_REGION": 460,
          "METRO": 514,
          "ROI": 514,
          "SPECIAL": 541
        },
        {
          "w": 30.5,
          "INTRA_CITY": 475,
          "INTRA_REGION": 475,
          "METRO": 531,
          "ROI": 531,
          "SPECIAL": 559
        },
        {
          "w": 31,
          "INTRA_CITY": 475,
          "INTRA_REGION": 475,
          "METRO": 531,
          "ROI": 531,
          "SPECIAL": 559
        },
        {
          "w": 31.5,
          "INTRA_CITY": 490,
          "INTRA_REGION": 490,
          "METRO": 548,
          "ROI": 548,
          "SPECIAL": 577
        },
        {
          "w": 32,
          "INTRA_CITY": 490,
          "INTRA_REGION": 490,
          "METRO": 548,
          "ROI": 548,
          "SPECIAL": 577
        },
        {
          "w": 32.5,
          "INTRA_CITY": 505,
          "INTRA_REGION": 505,
          "METRO": 565,
          "ROI": 565,
          "SPECIAL": 595
        },
        {
          "w": 33,
          "INTRA_CITY": 505,
          "INTRA_REGION": 505,
          "METRO": 565,
          "ROI": 565,
          "SPECIAL": 595
        },
        {
          "w": 33.5,
          "INTRA_CITY": 520,
          "INTRA_REGION": 520,
          "METRO": 582,
          "ROI": 582,
          "SPECIAL": 613
        },
        {
          "w": 34,
          "INTRA_CITY": 520,
          "INTRA_REGION": 520,
          "METRO": 582,
          "ROI": 582,
          "SPECIAL": 613
        },
        {
          "w": 34.5,
          "INTRA_CITY": 535,
          "INTRA_REGION": 535,
          "METRO": 599,
          "ROI": 599,
          "SPECIAL": 631
        },
        {
          "w": 35,
          "INTRA_CITY": 535,
          "INTRA_REGION": 535,
          "METRO": 599,
          "ROI": 599,
          "SPECIAL": 631
        },
        {
          "w": 35.5,
          "INTRA_CITY": 550,
          "INTRA_REGION": 550,
          "METRO": 616,
          "ROI": 616,
          "SPECIAL": 649
        },
        {
          "w": 36,
          "INTRA_CITY": 550,
          "INTRA_REGION": 550,
          "METRO": 616,
          "ROI": 616,
          "SPECIAL": 649
        },
        {
          "w": 36.5,
          "INTRA_CITY": 565,
          "INTRA_REGION": 565,
          "METRO": 633,
          "ROI": 633,
          "SPECIAL": 667
        },
        {
          "w": 37,
          "INTRA_CITY": 565,
          "INTRA_REGION": 565,
          "METRO": 633,
          "ROI": 633,
          "SPECIAL": 667
        },
        {
          "w": 37.5,
          "INTRA_CITY": 580,
          "INTRA_REGION": 580,
          "METRO": 650,
          "ROI": 650,
          "SPECIAL": 685
        },
        {
          "w": 38,
          "INTRA_CITY": 580,
          "INTRA_REGION": 580,
          "METRO": 650,
          "ROI": 650,
          "SPECIAL": 685
        },
        {
          "w": 38.5,
          "INTRA_CITY": 595,
          "INTRA_REGION": 595,
          "METRO": 667,
          "ROI": 667,
          "SPECIAL": 703
        },
        {
          "w": 39,
          "INTRA_CITY": 595,
          "INTRA_REGION": 595,
          "METRO": 667,
          "ROI": 667,
          "SPECIAL": 703
        },
        {
          "w": 39.5,
          "INTRA_CITY": 610,
          "INTRA_REGION": 610,
          "METRO": 684,
          "ROI": 684,
          "SPECIAL": 721
        },
        {
          "w": 40,
          "INTRA_CITY": 610,
          "INTRA_REGION": 610,
          "METRO": 684,
          "ROI": 684,
          "SPECIAL": 721
        },
        {
          "w": 40.5,
          "INTRA_CITY": 625,
          "INTRA_REGION": 625,
          "METRO": 701,
          "ROI": 701,
          "SPECIAL": 739
        },
        {
          "w": 41,
          "INTRA_CITY": 625,
          "INTRA_REGION": 625,
          "METRO": 701,
          "ROI": 701,
          "SPECIAL": 739
        },
        {
          "w": 41.5,
          "INTRA_CITY": 640,
          "INTRA_REGION": 640,
          "METRO": 718,
          "ROI": 718,
          "SPECIAL": 757
        },
        {
          "w": 42,
          "INTRA_CITY": 640,
          "INTRA_REGION": 640,
          "METRO": 718,
          "ROI": 718,
          "SPECIAL": 757
        },
        {
          "w": 42.5,
          "INTRA_CITY": 655,
          "INTRA_REGION": 655,
          "METRO": 735,
          "ROI": 735,
          "SPECIAL": 775
        },
        {
          "w": 43.5,
          "INTRA_CITY": 655,
          "INTRA_REGION": 655,
          "METRO": 735,
          "ROI": 735,
          "SPECIAL": 775
        },
        {
          "w": 44,
          "INTRA_CITY": 670,
          "INTRA_REGION": 670,
          "METRO": 752,
          "ROI": 752,
          "SPECIAL": 793
        },
        {
          "w": 44.5,
          "INTRA_CITY": 670,
          "INTRA_REGION": 670,
          "METRO": 752,
          "ROI": 752,
          "SPECIAL": 793
        },
        {
          "w": 45,
          "INTRA_CITY": 685,
          "INTRA_REGION": 685,
          "METRO": 769,
          "ROI": 769,
          "SPECIAL": 811
        },
        {
          "w": 45.5,
          "INTRA_CITY": 685,
          "INTRA_REGION": 685,
          "METRO": 769,
          "ROI": 769,
          "SPECIAL": 811
        },
        {
          "w": 46,
          "INTRA_CITY": 700,
          "INTRA_REGION": 700,
          "METRO": 786,
          "ROI": 786,
          "SPECIAL": 829
        },
        {
          "w": 46.5,
          "INTRA_CITY": 700,
          "INTRA_REGION": 700,
          "METRO": 786,
          "ROI": 786,
          "SPECIAL": 829
        },
        {
          "w": 47,
          "INTRA_CITY": 715,
          "INTRA_REGION": 715,
          "METRO": 803,
          "ROI": 803,
          "SPECIAL": 847
        },
        {
          "w": 47.5,
          "INTRA_CITY": 715,
          "INTRA_REGION": 715,
          "METRO": 803,
          "ROI": 803,
          "SPECIAL": 847
        },
        {
          "w": 48,
          "INTRA_CITY": 730,
          "INTRA_REGION": 730,
          "METRO": 820,
          "ROI": 820,
          "SPECIAL": 865
        },
        {
          "w": 48.5,
          "INTRA_CITY": 730,
          "INTRA_REGION": 730,
          "METRO": 820,
          "ROI": 820,
          "SPECIAL": 865
        },
        {
          "w": 49.5,
          "INTRA_CITY": 745,
          "INTRA_REGION": 745,
          "METRO": 837,
          "ROI": 837,
          "SPECIAL": 883
        },
        {
          "w": 50,
          "INTRA_CITY": 745,
          "INTRA_REGION": 745,
          "METRO": 837,
          "ROI": 837,
          "SPECIAL": 883
        },
        {
          "w": 50.5,
          "INTRA_CITY": 760,
          "INTRA_REGION": 760,
          "METRO": 854,
          "ROI": 854,
          "SPECIAL": 901
        },
        {
          "w": 51,
          "INTRA_CITY": 760,
          "INTRA_REGION": 760,
          "METRO": 854,
          "ROI": 854,
          "SPECIAL": 901
        },
        {
          "w": 52,
          "INTRA_CITY": 775,
          "INTRA_REGION": 775,
          "METRO": 871,
          "ROI": 871,
          "SPECIAL": 919
        },
        {
          "w": 53,
          "INTRA_CITY": 775,
          "INTRA_REGION": 775,
          "METRO": 871,
          "ROI": 871,
          "SPECIAL": 919
        },
        {
          "w": 53.5,
          "INTRA_CITY": 790,
          "INTRA_REGION": 790,
          "METRO": 888,
          "ROI": 888,
          "SPECIAL": 937
        },
        {
          "w": 54,
          "INTRA_CITY": 790,
          "INTRA_REGION": 790,
          "METRO": 888,
          "ROI": 888,
          "SPECIAL": 937
        },
        {
          "w": 55,
          "INTRA_CITY": 805,
          "INTRA_REGION": 805,
          "METRO": 905,
          "ROI": 905,
          "SPECIAL": 955
        },
        {
          "w": 55.5,
          "INTRA_CITY": 805,
          "INTRA_REGION": 805,
          "METRO": 905,
          "ROI": 905,
          "SPECIAL": 955
        },
        {
          "w": 57,
          "INTRA_CITY": 820,
          "INTRA_REGION": 820,
          "METRO": 922,
          "ROI": 922,
          "SPECIAL": 973
        },
        {
          "w": 58.5,
          "INTRA_CITY": 820,
          "INTRA_REGION": 820,
          "METRO": 922,
          "ROI": 922,
          "SPECIAL": 973
        },
        {
          "w": 60,
          "INTRA_CITY": 835,
          "INTRA_REGION": 835,
          "METRO": 939,
          "ROI": 939,
          "SPECIAL": 991
        },
        {
          "w": 60.5,
          "INTRA_CITY": 835,
          "INTRA_REGION": 835,
          "METRO": 939,
          "ROI": 939,
          "SPECIAL": 991
        },
        {
          "w": 62,
          "INTRA_CITY": 850,
          "INTRA_REGION": 850,
          "METRO": 956,
          "ROI": 956,
          "SPECIAL": 1009
        },
        {
          "w": 65,
          "INTRA_CITY": 850,
          "INTRA_REGION": 850,
          "METRO": 956,
          "ROI": 956,
          "SPECIAL": 1009
        },
        {
          "w": 68,
          "INTRA_CITY": 865,
          "INTRA_REGION": 865,
          "METRO": 973,
          "ROI": 973,
          "SPECIAL": 1027
        },
        {
          "w": 68.5,
          "INTRA_CITY": 865,
          "INTRA_REGION": 865,
          "METRO": 973,
          "ROI": 973,
          "SPECIAL": 1027
        },
        {
          "w": 72.5,
          "INTRA_CITY": 880,
          "INTRA_REGION": 880,
          "METRO": 990,
          "ROI": 990,
          "SPECIAL": 1045
        },
        {
          "w": 78.5,
          "INTRA_CITY": 880,
          "INTRA_REGION": 880,
          "METRO": 990,
          "ROI": 990,
          "SPECIAL": 1045
        },
        {
          "w": 80,
          "INTRA_CITY": 895,
          "INTRA_REGION": 895,
          "METRO": 1007,
          "ROI": 1007,
          "SPECIAL": 1063
        },
        {
          "w": 81,
          "INTRA_CITY": 895,
          "INTRA_REGION": 895,
          "METRO": 1007,
          "ROI": 1007,
          "SPECIAL": 1063
        },
        {
          "w": 86,
          "INTRA_CITY": 910,
          "INTRA_REGION": 910,
          "METRO": 1024,
          "ROI": 1024,
          "SPECIAL": 1081
        },
        {
          "w": 87.5,
          "INTRA_CITY": 910,
          "INTRA_REGION": 910,
          "METRO": 1024,
          "ROI": 1024,
          "SPECIAL": 1081
        },
        {
          "w": 90,
          "INTRA_CITY": 925,
          "INTRA_REGION": 925,
          "METRO": 1041,
          "ROI": 1041,
          "SPECIAL": 1099
        },
        {
          "w": 93.5,
          "INTRA_CITY": 925,
          "INTRA_REGION": 925,
          "METRO": 1041,
          "ROI": 1041,
          "SPECIAL": 1099
        },
        {
          "w": 95,
          "INTRA_CITY": 940,
          "INTRA_REGION": 940,
          "METRO": 1058,
          "ROI": 1058,
          "SPECIAL": 1117
        },
        {
          "w": 99.5,
          "INTRA_CITY": 940,
          "INTRA_REGION": 940,
          "METRO": 1058,
          "ROI": 1058,
          "SPECIAL": 1117
        }
      ],
      "rateSource": "ATS Rate.xlsx forward table (Dabster courier rate app)"
    },
    {
      "id": "delhivery_500g",
      "name": "Delhivery 500g",
      "aliases": [
        "delhivery"
      ],
      "active": true,
      "priceModel": "weight_slabs",
      "weightSlabs": [
        {
          "upTo": 0.5,
          "charge": 31
        }
      ],
      "addPerKg": 27,
      "addStep": 0.5,
      "codType": "max_flat_pct",
      "codFlat": 35,
      "codPercentage": 1.5,
      "codMinimum": 35,
      "fuelSurcharge": 0,
      "gstRate": 18,
      "rtoPercent": 100,
      "rtoCharge": 0,
      "extraCharges": [],
      "rates": {
        "INTRA_CITY": {
          "baseWeight": 0.5,
          "baseCharge": 31,
          "additionalRate": 27
        },
        "INTRA_REGION": {
          "baseWeight": 0.5,
          "baseCharge": 31,
          "additionalRate": 27
        },
        "METRO": {
          "baseWeight": 0.5,
          "baseCharge": 31,
          "additionalRate": 27
        },
        "ROI": {
          "baseWeight": 0.5,
          "baseCharge": 31,
          "additionalRate": 27
        },
        "SPECIAL": {
          "baseWeight": 0.5,
          "baseCharge": 31,
          "additionalRate": 27
        }
      }
    },
    {
      "id": "delhivery_3kg",
      "name": "Delhivery 3kg",
      "aliases": [
        "delhivery express"
      ],
      "active": true,
      "priceModel": "weight_slabs",
      "weightSlabs": [
        {
          "upTo": 3,
          "charge": 72
        }
      ],
      "addPerKg": 21,
      "addStep": 1,
      "codType": "max_flat_pct",
      "codFlat": 45,
      "codPercentage": 1.5,
      "codMinimum": 45,
      "fuelSurcharge": 0,
      "gstRate": 18,
      "rtoPercent": 100,
      "rtoCharge": 0,
      "extraCharges": [],
      "rates": {
        "INTRA_CITY": {
          "baseWeight": 3,
          "baseCharge": 72,
          "additionalRate": 21
        },
        "INTRA_REGION": {
          "baseWeight": 3,
          "baseCharge": 72,
          "additionalRate": 21
        },
        "METRO": {
          "baseWeight": 3,
          "baseCharge": 72,
          "additionalRate": 21
        },
        "ROI": {
          "baseWeight": 3,
          "baseCharge": 72,
          "additionalRate": 21
        },
        "SPECIAL": {
          "baseWeight": 3,
          "baseCharge": 72,
          "additionalRate": 21
        }
      }
    },
    {
      "id": "bluedart",
      "name": "BlueDart eCom Lite",
      "aliases": [
        "blue dart",
        "bluedart",
        "bluedart ecom",
        "bd"
      ],
      "active": true,
      "priceModel": "zone_slabs",
      "zoneSlabs": {
        "INTRA_CITY": [
          {
            "upTo": 0.5,
            "charge": 28
          },
          {
            "upTo": 1,
            "charge": 28
          },
          {
            "upTo": 1.5,
            "charge": 28.75
          },
          {
            "upTo": 3,
            "charge": 42
          }
        ],
        "INTRA_REGION": [
          {
            "upTo": 0.5,
            "charge": 28
          },
          {
            "upTo": 1,
            "charge": 30
          },
          {
            "upTo": 1.5,
            "charge": 32.75
          },
          {
            "upTo": 3,
            "charge": 42
          }
        ],
        "METRO": [
          {
            "upTo": 0.5,
            "charge": 28
          },
          {
            "upTo": 1,
            "charge": 35
          },
          {
            "upTo": 1.5,
            "charge": 38
          },
          {
            "upTo": 3,
            "charge": 52
          }
        ],
        "ROI": [
          {
            "upTo": 0.5,
            "charge": 28
          },
          {
            "upTo": 1,
            "charge": 35
          },
          {
            "upTo": 1.5,
            "charge": 38
          },
          {
            "upTo": 3,
            "charge": 52
          }
        ],
        "SPECIAL": [
          {
            "upTo": 0.5,
            "charge": 28
          },
          {
            "upTo": 1,
            "charge": 35
          },
          {
            "upTo": 1.5,
            "charge": 38
          },
          {
            "upTo": 3,
            "charge": 52
          }
        ]
      },
      "addPerKgZone": {
        "INTRA_CITY": 12,
        "INTRA_REGION": 12,
        "METRO": 14,
        "ROI": 14,
        "SPECIAL": 14
      },
      "codType": "max_flat_pct",
      "codFlat": 20,
      "codPercentage": 1.3,
      "codMinimum": 20,
      "fuelSurcharge": 0,
      "gstRate": 18,
      "rtoPercent": 65,
      "rtoCharge": 0,
      "extraCharges": [],
      "rates": {
        "INTRA_CITY": {
          "baseWeight": 0.5,
          "baseCharge": 28,
          "additionalRate": 12
        },
        "INTRA_REGION": {
          "baseWeight": 0.5,
          "baseCharge": 28,
          "additionalRate": 12
        },
        "METRO": {
          "baseWeight": 0.5,
          "baseCharge": 28,
          "additionalRate": 14
        },
        "ROI": {
          "baseWeight": 0.5,
          "baseCharge": 28,
          "additionalRate": 14
        },
        "SPECIAL": {
          "baseWeight": 0.5,
          "baseCharge": 28,
          "additionalRate": 14
        }
      }
    },
    {
      "id": "dtdc_7d",
      "name": "DTDC B2C Smart Express",
      "aliases": [
        "dtdc",
        "dtdc 7d",
        "dtdc express",
        "dtdc smart express",
        "dtdc b2c smart"
      ],
      "active": true,
      "priceModel": "weight_slabs",
      "weightSlabs": [
        {
          "upTo": 0.5,
          "charge": 25
        },
        {
          "upTo": 1,
          "charge": 44
        },
        {
          "upTo": 2,
          "charge": 56
        },
        {
          "upTo": 3,
          "charge": 67
        }
      ],
      "addPerKg": 14,
      "addStep": 1,
      "codType": "flat",
      "codFlat": 11,
      "codPercentage": 0,
      "codMinimum": 11,
      "fuelSurcharge": 0,
      "gstRate": 18,
      "rtoPercent": 70,
      "rtoCharge": 0,
      "extraCharges": [],
      "rates": {
        "INTRA_CITY": {
          "baseWeight": 0.5,
          "baseCharge": 25,
          "additionalRate": 19
        },
        "INTRA_REGION": {
          "baseWeight": 0.5,
          "baseCharge": 25,
          "additionalRate": 19
        },
        "METRO": {
          "baseWeight": 0.5,
          "baseCharge": 25,
          "additionalRate": 19
        },
        "ROI": {
          "baseWeight": 0.5,
          "baseCharge": 25,
          "additionalRate": 19
        },
        "SPECIAL": {
          "baseWeight": 0.5,
          "baseCharge": 25,
          "additionalRate": 19
        }
      }
    },
    {
      "id": "dtdc_7x",
      "name": "DTDC B2C Priority",
      "aliases": [
        "dtdc 7x",
        "dtdc priority",
        "dtdc express 7x",
        "dtdc air",
        "dtdc b2c priority"
      ],
      "active": true,
      "priceModel": "per_500g",
      "per500Zone": {
        "INTRA_CITY": 34,
        "INTRA_REGION": 34,
        "METRO": 34,
        "ROI": 34,
        "SPECIAL": 34
      },
      "codType": "flat",
      "codFlat": 11,
      "codPercentage": 0,
      "codMinimum": 11,
      "fuelSurcharge": 0,
      "gstRate": 18,
      "rtoPercent": 65,
      "rtoCharge": 0,
      "extraCharges": [],
      "rates": {
        "INTRA_CITY": {
          "baseWeight": 0.5,
          "baseCharge": 34,
          "additionalRate": 34
        },
        "INTRA_REGION": {
          "baseWeight": 0.5,
          "baseCharge": 34,
          "additionalRate": 34
        },
        "METRO": {
          "baseWeight": 0.5,
          "baseCharge": 34,
          "additionalRate": 34
        },
        "ROI": {
          "baseWeight": 0.5,
          "baseCharge": 34,
          "additionalRate": 34
        },
        "SPECIAL": {
          "baseWeight": 0.5,
          "baseCharge": 34,
          "additionalRate": 34
        }
      }
    },
    {
      "id": "ekart",
      "name": "Ekart",
      "aliases": [
        "e-kart",
        "flipkart ekart"
      ],
      "active": true,
      "priceModel": "weight_slabs",
      "weightSlabs": [
        {
          "upTo": 2,
          "charge": 32
        },
        {
          "upTo": 3,
          "charge": 52
        }
      ],
      "addPerKg": 15,
      "addStep": 1,
      "codType": "max_flat_pct",
      "codFlat": 17,
      "codPercentage": 1.5,
      "codMinimum": 17,
      "fuelSurcharge": 0,
      "gstRate": 18,
      "rtoCharge": 0,
      "extraCharges": [],
      "rates": {
        "INTRA_CITY": {
          "baseWeight": 2,
          "baseCharge": 32,
          "additionalRate": 15
        },
        "INTRA_REGION": {
          "baseWeight": 2,
          "baseCharge": 32,
          "additionalRate": 15
        },
        "METRO": {
          "baseWeight": 2,
          "baseCharge": 32,
          "additionalRate": 15
        },
        "ROI": {
          "baseWeight": 2,
          "baseCharge": 32,
          "additionalRate": 15
        },
        "SPECIAL": {
          "baseWeight": 2,
          "baseCharge": 32,
          "additionalRate": 15
        }
      }
    },
    {
      "id": "trackon_air",
      "name": "Trackon Air",
      "aliases": [
        "trackon",
        "trackon by air",
        "trackon air standard"
      ],
      "active": true,
      "priceModel": "per_500g",
      "per500Zone": {
        "INTRA_CITY": 25,
        "INTRA_REGION": 25,
        "METRO": 27,
        "ROI": 27,
        "SPECIAL": 30
      },
      "codType": "none",
      "codFlat": 0,
      "codPercentage": 0,
      "codMinimum": 0,
      "fuelSurcharge": 0,
      "gstRate": 18,
      "rtoCharge": 0,
      "extraCharges": [],
      "rates": {
        "INTRA_CITY": {
          "baseWeight": 0.5,
          "baseCharge": 25,
          "additionalRate": 25
        },
        "INTRA_REGION": {
          "baseWeight": 0.5,
          "baseCharge": 25,
          "additionalRate": 25
        },
        "METRO": {
          "baseWeight": 0.5,
          "baseCharge": 27,
          "additionalRate": 27
        },
        "ROI": {
          "baseWeight": 0.5,
          "baseCharge": 27,
          "additionalRate": 27
        },
        "SPECIAL": {
          "baseWeight": 0.5,
          "baseCharge": 30,
          "additionalRate": 30
        }
      }
    },
    {
      "id": "trackon_surface",
      "name": "Trackon Surface",
      "aliases": [
        "trackon surface express",
        "trackon by surface"
      ],
      "active": true,
      "priceModel": "surface_min3",
      "first3Zone": {
        "INTRA_CITY": 38,
        "INTRA_REGION": 38,
        "METRO": 46,
        "ROI": 46,
        "SPECIAL": 55
      },
      "addKgZone": {
        "INTRA_CITY": 12,
        "INTRA_REGION": 12,
        "METRO": 14,
        "ROI": 14,
        "SPECIAL": 16
      },
      "codType": "none",
      "codFlat": 0,
      "codPercentage": 0,
      "codMinimum": 0,
      "fuelSurcharge": 0,
      "gstRate": 18,
      "rtoCharge": 0,
      "extraCharges": [],
      "rates": {
        "INTRA_CITY": {
          "baseWeight": 3,
          "baseCharge": 38,
          "additionalRate": 12
        },
        "INTRA_REGION": {
          "baseWeight": 3,
          "baseCharge": 38,
          "additionalRate": 12
        },
        "METRO": {
          "baseWeight": 3,
          "baseCharge": 46,
          "additionalRate": 14
        },
        "ROI": {
          "baseWeight": 3,
          "baseCharge": 46,
          "additionalRate": 14
        },
        "SPECIAL": {
          "baseWeight": 3,
          "baseCharge": 55,
          "additionalRate": 16
        }
      }
    },
    {
      "id": "trackon_prime",
      "name": "Trackon Prime",
      "aliases": [
        "trackon prime express",
        "trackon priority"
      ],
      "active": false,
      "priceModel": "base_add",
      "codType": "none",
      "codFlat": 0,
      "codPercentage": 0,
      "codMinimum": 0,
      "fuelSurcharge": 0,
      "gstRate": 18,
      "rtoCharge": 0,
      "extraCharges": [],
      "rates": {
        "INTRA_CITY": {
          "baseWeight": 0.5,
          "baseCharge": 80,
          "additionalRate": 35
        },
        "INTRA_REGION": {
          "baseWeight": 0.5,
          "baseCharge": 125,
          "additionalRate": 60
        },
        "METRO": {
          "baseWeight": 0.5,
          "baseCharge": 150,
          "additionalRate": 90
        },
        "ROI": {
          "baseWeight": 0.5,
          "baseCharge": 175,
          "additionalRate": 120
        },
        "SPECIAL": {
          "baseWeight": 0.5,
          "baseCharge": 200,
          "additionalRate": 150
        }
      }
    },
    {
      "id": "shiprocket",
      "name": "Shiprocket",
      "aliases": [
        "ship rocket",
        "shiprocket platform"
      ],
      "active": true,
      "priceModel": "weight_slabs",
      "weightSlabs": [
        {
          "upTo": 0.25,
          "charge": 25
        },
        {
          "upTo": 0.5,
          "charge": 28
        },
        {
          "upTo": 1,
          "charge": 56
        },
        {
          "upTo": 3,
          "charge": 65
        }
      ],
      "addPerKg": 18,
      "addStep": 1,
      "codType": "flat",
      "codFlat": 18,
      "codPercentage": 0,
      "codMinimum": 18,
      "fuelSurcharge": 0,
      "gstRate": 18,
      "rtoCharge": 0,
      "extraCharges": [],
      "rates": {
        "INTRA_CITY": {
          "baseWeight": 1,
          "baseCharge": 56,
          "additionalRate": 18
        },
        "INTRA_REGION": {
          "baseWeight": 1,
          "baseCharge": 56,
          "additionalRate": 18
        },
        "METRO": {
          "baseWeight": 1,
          "baseCharge": 56,
          "additionalRate": 18
        },
        "ROI": {
          "baseWeight": 1,
          "baseCharge": 56,
          "additionalRate": 18
        },
        "SPECIAL": {
          "baseWeight": 1,
          "baseCharge": 56,
          "additionalRate": 18
        }
      }
    },
    {
      "id": "maruti",
      "name": "Maruti Courier",
      "aliases": [
        "shree maruti",
        "maruti",
        "maruti courier services"
      ],
      "active": true,
      "priceModel": "per_kg_tiers",
      "zoneColMap": {
        "INTRA_CITY": "state",
        "INTRA_REGION": "state",
        "METRO": "metro",
        "ROI": "roi",
        "SPECIAL": "special"
      },
      "perKgTiers": [
        {
          "upTo": 1,
          "rates": {
            "state": 20,
            "zone": 25,
            "metro": 50,
            "roi": 60,
            "special": 80
          }
        },
        {
          "upTo": 5,
          "rates": {
            "state": 19,
            "zone": 24,
            "metro": 49,
            "roi": 59,
            "special": 79
          }
        },
        {
          "upTo": 10,
          "rates": {
            "state": 18,
            "zone": 22,
            "metro": 47,
            "roi": 57,
            "special": 77
          }
        },
        {
          "upTo": 25,
          "rates": {
            "state": 18,
            "zone": 22,
            "metro": 47,
            "roi": 57,
            "special": 77
          }
        },
        {
          "upTo": 999,
          "rates": {
            "state": 17,
            "zone": 20,
            "metro": 45,
            "roi": 55,
            "special": 75
          }
        }
      ],
      "codType": "none",
      "codFlat": 0,
      "codPercentage": 0,
      "codMinimum": 0,
      "fuelSurcharge": 0,
      "gstRate": 18,
      "rtoCharge": 0,
      "extraCharges": [],
      "rates": {
        "INTRA_CITY": {
          "baseWeight": 1,
          "baseCharge": 20,
          "additionalRate": 19
        },
        "INTRA_REGION": {
          "baseWeight": 1,
          "baseCharge": 20,
          "additionalRate": 19
        },
        "METRO": {
          "baseWeight": 1,
          "baseCharge": 50,
          "additionalRate": 49
        },
        "ROI": {
          "baseWeight": 1,
          "baseCharge": 60,
          "additionalRate": 59
        },
        "SPECIAL": {
          "baseWeight": 1,
          "baseCharge": 80,
          "additionalRate": 79
        }
      }
    }
  ],
  "lastUpdated": "2026-11-13"
};
