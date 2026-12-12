import Layout from "../../components/layout/Layout";
import Hero from "../../components/home/Hero/Hero";
import FeaturedProducts from "../../components/home/FeaturedProducts";
import SaleBanner from "../../components/home/SaleBanner";

function HomePage() {
  return (
    <Layout>
      <SaleBanner />
      <Hero />
      <FeaturedProducts />
    </Layout>
  );
}

export default HomePage;
