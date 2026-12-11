// Realistic SAMPLE data for mock mode (MOCK_1688=1).
// Shape mirrors what `1688 offer --json --pro` / `1688 search --json` return
// (priceTiers, attributes, packageInfo, SKUs, supplier). These are NOT real
// 1688 listings — prices/suppliers are invented examples for website dev only.

const SUPPLIERS = [
  {
    companyName: 'Guangzhou Denim Works Co., Ltd. (sample)',
    memberId: 'b2b-sample-denimworks',
    shopUrl: 'https://example.invalid/shop/denimworks',
    location: 'Guangzhou, Guangdong',
    serviceYears: 6,
    factoryVerified: true,
    superFactory: false,
    repeatRate: 0.42,
    responseRate: 0.91,
    orders90d: 1284,
    amount90d: 312000,
    score: 87,
  },
  {
    companyName: 'Shenzhen Urban Man Apparel Factory (sample)',
    memberId: 'b2b-sample-urbanman',
    shopUrl: 'https://example.invalid/shop/urbanman',
    location: 'Shenzhen, Guangdong',
    serviceYears: 4,
    factoryVerified: true,
    superFactory: true,
    repeatRate: 0.38,
    responseRate: 0.85,
    orders90d: 942,
    amount90d: 210500,
    score: 82,
  },
];

const OFFERS = [
  {
    offerId: '628196518518',
    title: 'Men\'s Boxy Oversized Denim Jacket Light Grey Wash (sample)',
    image: 'https://example.invalid/images/denim-jacket-grey.jpg',
    images: [
      'https://example.invalid/images/denim-jacket-grey.jpg',
      'https://example.invalid/images/denim-jacket-grey-2.jpg',
    ],
    price: 58.5,
    priceTiers: [
      { minQty: 2, price: 68.0 },
      { minQty: 10, price: 62.0 },
      { minQty: 50, price: 58.5 },
      { minQty: 200, price: 54.0 },
    ],
    moq: 2,
    currency: 'CNY',
    orderCount: 3120,
    repurchaseRate: 0.31,
    attributes: { material: '100% cotton denim', fit: 'Oversized / Boxy', wash: 'Light grey', sizes: 'XS–XL' },
    packageInfo: { weightKg: 0.9, packing: '1 pc / polybag' },
    skus: [
      { skuId: '6070845665229', spec: 'Light Grey / L', price: 62.0 },
      { skuId: '6070845665230', spec: 'Light Grey / XL', price: 62.0 },
      { skuId: '6070845665231', spec: 'Brown Wash / L', price: 62.0 },
    ],
    supplier: SUPPLIERS[1],
  },
  {
    offerId: '967417789506',
    title: 'Men\'s Brown Washed Denim Jacket Zip Front (sample)',
    image: 'https://example.invalid/images/denim-jacket-brown.jpg',
    images: ['https://example.invalid/images/denim-jacket-brown.jpg'],
    price: 61.0,
    priceTiers: [
      { minQty: 2, price: 71.0 },
      { minQty: 20, price: 65.0 },
      { minQty: 100, price: 61.0 },
    ],
    moq: 2,
    currency: 'CNY',
    orderCount: 1875,
    repurchaseRate: 0.27,
    attributes: { material: 'Cotton-poly denim', fit: 'Regular', wash: 'Brown', sizes: 'S–XXL' },
    packageInfo: { weightKg: 0.85, packing: '1 pc / polybag' },
    skus: [
      { skuId: '6070845665240', spec: 'Brown / M', price: 65.0 },
      { skuId: '6070845665241', spec: 'Brown / L', price: 65.0 },
    ],
    supplier: SUPPLIERS[0],
  },
  {
    offerId: '817273094122',
    title: 'Quilted Lined Hooded Shirt Jacket Grey (sample)',
    image: 'https://example.invalid/images/hooded-jacket-grey.jpg',
    images: ['https://example.invalid/images/hooded-jacket-grey.jpg'],
    price: 74.0,
    priceTiers: [
      { minQty: 2, price: 82.0 },
      { minQty: 30, price: 74.0 },
    ],
    moq: 2,
    currency: 'CNY',
    orderCount: 640,
    repurchaseRate: 0.22,
    attributes: { material: 'Cotton twill, quilted lining', fit: 'Regular', hood: 'Attached grey hood', sizes: 'S–XXL' },
    packageInfo: { weightKg: 1.1, packing: '1 pc / polybag' },
    skus: [{ skuId: '6070845665250', spec: 'Grey / M', price: 74.0 }],
    supplier: SUPPLIERS[0],
  },
];

function mockSearch(keyword) {
  return {
    keyword: keyword || 'denim jacket',
    total: OFFERS.length,
    offers: OFFERS.map((o) => ({
      offerId: o.offerId,
      title: o.title,
      image: o.image,
      price: o.price,
      priceTiers: o.priceTiers,
      moq: o.moq,
      currency: o.currency,
      orderCount: o.orderCount,
      repurchaseRate: o.repurchaseRate,
      supplier: { companyName: o.supplier.companyName, memberId: o.supplier.memberId, location: o.supplier.location, factoryVerified: o.supplier.factoryVerified },
    })),
  };
}

function mockOffer(offerId) {
  return OFFERS.find((o) => o.offerId === String(offerId)) || OFFERS[0];
}

function mockSuppliers(keyword) {
  return { keyword: keyword || '', total: SUPPLIERS.length, suppliers: SUPPLIERS };
}

module.exports = { OFFERS, SUPPLIERS, mockSearch, mockOffer, mockSuppliers };
