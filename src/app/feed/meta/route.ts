import { createPublicSupabase } from "@/lib/supabase/public";

export const runtime = "edge";
// 每次請求都重新查資料庫，避免把資料庫異常時的空結果當成正常目錄快取起來
export const dynamic = "force-dynamic";

// Meta（Facebook / Instagram）商品目錄用的商品資料檔，
// 在商務管理工具的「使用網址」填入 https://網站網址/feed/meta 即可，Meta 會定期自動來讀取。
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://bova-living.com";
const BRAND = process.env.NEXT_PUBLIC_SITE_NAME || "Bova Living";

function escapeXml(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function htmlToText(html: string) {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

type FeedProduct = {
  id: string;
  name: string;
  slug: string;
  price: number;
  size_prices: { label: string; price: number }[] | null;
  stock: number;
  description: string | null;
  categories: { name: string } | { name: string }[] | null;
  product_images: { url: string; sort_order: number }[] | null;
};

export async function GET() {
  const supabase = createPublicSupabase();
  const { data, error } = await supabase
    .from("products")
    .select(
      "id, name, slug, price, size_prices, stock, description, categories(name), product_images(url, sort_order)"
    )
    .eq("status", "published")
    .order("sort_order")
    .order("created_at", { ascending: false });

  // 資料庫出錯時不能回傳空目錄，否則 Meta 會以為所有商品都下架了
  if (error || !data) {
    return new Response("Service temporarily unavailable", {
      status: 503,
      headers: { "Cache-Control": "no-store", "Retry-After": "600" },
    });
  }

  const items = (data as unknown as FeedProduct[])
    .map((p) => {
      const images = (p.product_images ?? []).slice().sort((a, b) => a.sort_order - b.sort_order);
      // Meta 規定每個商品一定要有圖片，沒有圖片的先略過
      if (images.length === 0) return null;

      const sizePrices = p.size_prices ?? [];
      const price =
        sizePrices.length > 0 ? Math.min(...sizePrices.map((s) => s.price)) : p.price;
      const description = (p.description ? htmlToText(p.description) : "").slice(0, 4000) || p.name;
      const category = Array.isArray(p.categories) ? p.categories[0] : p.categories;

      const extraImages = images
        .slice(1, 10)
        .map((i) => `<g:additional_image_link>${escapeXml(i.url)}</g:additional_image_link>`)
        .join("");

      return `<item>
<g:id>${escapeXml(p.id)}</g:id>
<g:title>${escapeXml(p.name.slice(0, 200))}</g:title>
<g:description>${escapeXml(description)}</g:description>
<g:link>${escapeXml(`${SITE_URL}/product/${p.slug}`)}</g:link>
<g:image_link>${escapeXml(images[0].url)}</g:image_link>
${extraImages}
<g:availability>${p.stock > 0 ? "in stock" : "out of stock"}</g:availability>
<g:condition>new</g:condition>
<g:price>${price.toFixed(2)} TWD</g:price>
<g:brand>${escapeXml(BRAND)}</g:brand>${
        category?.name ? `\n<g:product_type>${escapeXml(category.name)}</g:product_type>` : ""
      }
</item>`;
    })
    .filter(Boolean)
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
<channel>
<title>${escapeXml(BRAND)}</title>
<link>${escapeXml(SITE_URL)}</link>
<description>${escapeXml(BRAND)} 商品目錄</description>
${items}
</channel>
</rss>`;

  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
